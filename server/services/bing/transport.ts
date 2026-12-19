import {
  safeFetch,
  type SafeFetch,
  type SafeFetchResult,
} from "#server/infra/outbound/safe-fetch";
import { getRateLimiter } from "#server/utils/rate-limiter";

import {
  BING_HTTP_MAX_BYTES,
  BING_HTTP_TIMEOUT_MS,
  BING_LINKCOUNT_MAX_PAGES,
  BING_RATE_MAX_WAIT_SECONDS,
  BING_RATE_PER_MINUTE,
  BING_RATE_WINDOW_SECONDS,
  BING_SUBMIT_MAX_URLS,
} from "./limits";
import { BingClientError, bodyIsApiError, classifyBingError } from "./errors";
import {
  parseCrawlIssues,
  parseCrawlStats,
  parseLinkCounts,
  parsePageStats,
  parseQueryStats,
  parseQuota,
  parseTokenResponse,
  parseTrafficStats,
  parseUrlLinks,
  parseUserSites,
} from "./parse";
import type {
  BingLinkCountRaw,
  BingTokenResponse,
  BingTransport,
} from "./types";

/**
 * The real `BingTransport`. JSON endpoints only, Bearer token in a header,
 * every request through `safeFetch` without redirects. Errors carry the method
 * name and a class, never anything Bing answered.
 */

export const BING_API_BASE = "https://www.bing.com/webmaster/api.svc/json";
export const BING_TOKEN_URL = "https://www.bing.com/webmasters/oauth/token";

/** Parameters whose string values Bing's samples show JSON-quoted. */
const QUOTED_PARAMS = new Set(["query", "page", "link", "url"]);

/**
 * The one place that decides how a query parameter is written. `siteUrl` and
 * numbers go plain; text parameters are JSON strings (`%22value%22`). If a
 * live test shows the quotes are wrong, change `QUOTED_PARAMS` here.
 */
export function encodeParam(name: string, value: string | number): string {
  if (typeof value === "string" && QUOTED_PARAMS.has(name)) {
    return JSON.stringify(value);
  }
  return String(value);
}

export type BingLimiter = (
  key: string,
) => Promise<{ allowed: boolean; resetAt: number }>;

export const redisBingLimiter: BingLimiter = async (key) => {
  const limiter = await getRateLimiter();
  return limiter.checkRateLimit(
    key,
    1,
    BING_RATE_PER_MINUTE,
    BING_RATE_WINDOW_SECONDS,
  );
};

export type BingTransportDeps = {
  fetch?: SafeFetch;
  limiter?: BingLimiter;
  sleep?: (ms: number) => Promise<void>;
};

const realSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

let overrides: BingTransportDeps = {};

/** Tests replace the network; call with nothing to restore the real one. */
export function __setBingTransportDepsForTests(deps?: BingTransportDeps): void {
  overrides = deps ?? {};
}

function resolveDeps(deps?: BingTransportDeps) {
  return {
    fetch: deps?.fetch ?? overrides.fetch ?? safeFetch,
    limiter: deps?.limiter ?? overrides.limiter ?? redisBingLimiter,
    sleep: deps?.sleep ?? overrides.sleep ?? realSleep,
  };
}

function retryAfterOf(headers: Headers): number | undefined {
  const value = headers.get("retry-after")?.trim() ?? "";
  if (/^\d+$/.test(value)) return Number(value);
  const date = Date.parse(value);
  if (!Number.isNaN(date)) {
    return Math.max(1, Math.ceil((date - Date.now()) / 1000));
  }
  return undefined;
}

function parseJson(result: SafeFetchResult): unknown {
  const text = result.body?.toString("utf8") ?? "";
  if (text.trim() === "") return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** Unwraps the WCF `{"d": ...}` envelope; `__type` fields are ignored later. */
function unwrap(body: unknown): unknown {
  if (typeof body === "object" && body !== null && !Array.isArray(body)) {
    const record = body as Record<string, unknown>;
    if ("d" in record) return record.d;
  }
  return body;
}

type Call = {
  method: string;
  query?: Record<string, string | number>;
  /** Sent as JSON with a POST. */
  json?: unknown;
};

export type CreateBingTransportOptions = {
  accessToken: string;
  connectionId: number;
  deps?: BingTransportDeps;
};

export function createBingTransport(
  options: CreateBingTransportOptions,
): BingTransport {
  const deps = resolveDeps(options.deps);
  const limiterKey = `bing:rl:${options.connectionId}`;

  async function takeTurn(method: string): Promise<void> {
    let waited = 0;
    for (;;) {
      let turn: { allowed: boolean; resetAt: number };
      try {
        turn = await deps.limiter(limiterKey);
      } catch {
        throw new BingClientError("RATE_LIMIT", method);
      }
      if (turn.allowed) return;
      // The limiter reports the end of its window, not the next free token,
      // so the wait comes from the refill rate.
      const wait = Math.max(
        1,
        Math.ceil(BING_RATE_WINDOW_SECONDS / BING_RATE_PER_MINUTE),
      );
      if (waited + wait > BING_RATE_MAX_WAIT_SECONDS) {
        throw new BingClientError("RATE_LIMIT", method, {
          retryAfterSeconds: wait,
        });
      }
      waited += wait;
      await deps.sleep(wait * 1000);
    }
  }

  /** Returns the unwrapped `d` of a successful answer. */
  async function call({ method, query, json }: Call): Promise<unknown> {
    await takeTurn(method);
    const params = new URLSearchParams();
    for (const [name, value] of Object.entries(query ?? {})) {
      params.set(name, encodeParam(name, value));
    }
    const search = params.toString();
    const url = `${BING_API_BASE}/${method}${search ? `?${search}` : ""}`;
    const isPost = json !== undefined;
    const result = await deps.fetch(url, {
      method: isPost ? "POST" : "GET",
      headers: {
        accept: "application/json",
        authorization: `Bearer ${options.accessToken}`,
        ...(isPost
          ? { "content-type": "application/json; charset=utf-8" }
          : {}),
      },
      ...(isPost ? { body: JSON.stringify(json) } : {}),
      maxRedirects: 0,
      timeoutMs: BING_HTTP_TIMEOUT_MS,
      maxBytes: BING_HTTP_MAX_BYTES,
      readBody: () => true,
    });

    if (result.error) throw new BingClientError("TRANSIENT", method);
    const status = result.finalStatus ?? 0;
    if (status >= 300 && status < 400) {
      throw new BingClientError("TRANSIENT", method, { status });
    }
    const body = parseJson(result);
    if (status >= 400 || status < 200) {
      throw classifyBingError(
        status,
        body,
        method,
        retryAfterOf(result.headers),
      );
    }
    if (result.truncated) {
      throw new BingClientError("TRANSIENT", method, { status });
    }
    if (body === undefined) throw new BingClientError("SCHEMA", method);
    if (bodyIsApiError(body)) throw classifyBingError(200, body, method);
    return unwrap(body);
  }

  const site = (siteUrl: string) => ({ siteUrl });

  return {
    async getUserSites() {
      return parseUserSites(await call({ method: "GetUserSites" }));
    },
    async getRankAndTrafficStats(siteUrl) {
      return parseTrafficStats(
        await call({ method: "GetRankAndTrafficStats", query: site(siteUrl) }),
      );
    },
    async getQueryStats(siteUrl) {
      return parseQueryStats(
        await call({ method: "GetQueryStats", query: site(siteUrl) }),
      );
    },
    async getPageStats(siteUrl) {
      return parsePageStats(
        await call({ method: "GetPageStats", query: site(siteUrl) }),
      );
    },
    async getCrawlStats(siteUrl) {
      return parseCrawlStats(
        await call({ method: "GetCrawlStats", query: site(siteUrl) }),
      );
    },
    async getCrawlIssues(siteUrl) {
      return parseCrawlIssues(
        await call({ method: "GetCrawlIssues", query: site(siteUrl) }),
      );
    },
    async getLinkCounts(siteUrl, page) {
      return parseLinkCounts(
        await call({
          method: "GetLinkCounts",
          query: { ...site(siteUrl), page },
        }),
      );
    },
    async getUrlLinks(siteUrl, link, page) {
      return parseUrlLinks(
        await call({
          method: "GetUrlLinks",
          query: { ...site(siteUrl), link, page },
        }),
      );
    },
    async getUrlSubmissionQuota(siteUrl) {
      return parseQuota(
        await call({ method: "GetUrlSubmissionQuota", query: site(siteUrl) }),
      );
    },
    async submitUrlBatch(siteUrl, urls) {
      if (urls.length === 0) return;
      if (urls.length > BING_SUBMIT_MAX_URLS) {
        throw new BingClientError("BAD_REQUEST", "SubmitUrlBatch");
      }
      const json = { siteUrl, urlList: urls };
      try {
        await call({ method: "SubmitUrlBatch", json });
      } catch (error) {
        // The samples spell it `SubmitUrlbatch`; try that once on a plain 404.
        if (error instanceof BingClientError && error.status === 404) {
          await call({ method: "SubmitUrlbatch", json });
          return;
        }
        throw error;
      }
    },
  };
}

/**
 * Reads every page of `GetLinkCounts`, up to the cap. `truncated` tells the
 * caller Bing had more than the cap allowed.
 */
export async function collectLinkCounts(
  transport: BingTransport,
  siteUrl: string,
  maxPages: number = BING_LINKCOUNT_MAX_PAGES,
): Promise<{
  pages: { links: BingLinkCountRaw[]; totalPages: number }[];
  truncated: boolean;
}> {
  const pages: { links: BingLinkCountRaw[]; totalPages: number }[] = [];
  let totalPages = 1;
  for (let page = 0; page < totalPages && page < maxPages; page += 1) {
    const answer = await transport.getLinkCounts(siteUrl, page);
    pages.push(answer);
    totalPages = answer.totalPages;
  }
  return { pages, truncated: totalPages > maxPages };
}

/**
 * POSTs to the token endpoint as a form and returns the parsed answer. A 400 or
 * 401 (`invalid_grant`, bad client) is `AUTH_ERROR`; the body is never copied
 * into an error.
 */
export async function requestBingToken(
  form: Record<string, string>,
  deps?: BingTransportDeps,
): Promise<BingTokenResponse> {
  const resolved = resolveDeps(deps);
  const result = await resolved.fetch(BING_TOKEN_URL, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(form).toString(),
    maxRedirects: 0,
    timeoutMs: BING_HTTP_TIMEOUT_MS,
    maxBytes: BING_HTTP_MAX_BYTES,
    readBody: () => true,
  });
  if (result.error) throw new BingClientError("TRANSIENT", "token");
  const status = result.finalStatus ?? 0;
  if (status === 400 || status === 401 || status === 403) {
    throw new BingClientError("AUTH_ERROR", "token", { status });
  }
  if (status === 429) {
    throw new BingClientError("RATE_LIMIT", "token", {
      status,
      ...(retryAfterOf(result.headers) === undefined
        ? {}
        : { retryAfterSeconds: retryAfterOf(result.headers) }),
    });
  }
  if (status < 200 || status >= 300 || result.truncated) {
    throw new BingClientError("TRANSIENT", "token", { status });
  }
  const body = parseJson(result);
  if (body === undefined || body === null) {
    throw new BingClientError("SCHEMA", "token");
  }
  return parseTokenResponse(body);
}
