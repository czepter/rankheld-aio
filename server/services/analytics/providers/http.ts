import {
  safeFetch,
  type SafeFetch,
  type SafeFetchResult,
} from "#server/infra/outbound/safe-fetch";
import { getRateLimiter } from "#server/utils/rate-limiter";

import { AnalyticsClientError } from "./errors";
import type { AnalyticsRateLimit } from "./types";

/**
 * Every request to an address a user typed, and to the hosted services, goes
 * through here: `safeFetch` (https, public addresses only), no redirect is
 * followed, answers are capped in size and time. The token travels in a header
 * or a POST body, never in a URL, and no error carries anything the source
 * answered.
 */

export const ANALYTICS_HTTP_TIMEOUT_MS = 30_000;
export const ANALYTICS_HTTP_MAX_BYTES = 10 * 1024 * 1024;
/** The longest wait for a 429. One that asks for more fails at once. */
const RETRY_AFTER_MAX_SECONDS = 60;
/**
 * All waits of one client for 429s together, so that a source that refuses
 * every first attempt cannot keep a job busy for hours.
 */
const RETRY_AFTER_TOTAL_SECONDS = 600;
/** The wait for a 429 that names no time and has no budget to go by. */
const RETRY_AFTER_DEFAULT_SECONDS = 15;

export type AnalyticsHttpRequest = {
  url: string;
  headers?: Record<string, string>;
  /** Sent as `application/x-www-form-urlencoded` with a POST. */
  form?: Record<string, string>;
  /** Sent as JSON with a POST. */
  json?: unknown;
};

export type AnalyticsHttp = (request: AnalyticsHttpRequest) => Promise<unknown>;

export type AnalyticsLimiter = (
  budget: AnalyticsRateLimit,
) => Promise<{ allowed: boolean; resetAt: number }>;

export const redisAnalyticsLimiter: AnalyticsLimiter = async (budget) => {
  const limiter = await getRateLimiter();
  return limiter.checkRateLimit(
    budget.key,
    1,
    budget.limit,
    budget.windowSeconds,
  );
};

export type AnalyticsHttpOptions = {
  /** The request budget; without it nothing is counted. */
  budget?: AnalyticsRateLimit;
  /**
   * How long a request may wait for its turn. Past that it fails with
   * `RATE_LIMIT` and the job backs off.
   */
  maxWaitSeconds?: number;
  /** What an error status means for this source, if not the usual. */
  mapStatus?: (status: number) => AnalyticsClientError | null;
};

let fetchImpl: SafeFetch = safeFetch;
let limiterImpl: AnalyticsLimiter = redisAnalyticsLimiter;
let sleepImpl = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Tests replace the transport; pass nothing to restore the real one. */
export function __setAnalyticsTransportForTests(deps?: {
  fetch?: SafeFetch;
  limiter?: AnalyticsLimiter;
  sleep?: (ms: number) => Promise<void>;
}): void {
  fetchImpl = deps?.fetch ?? safeFetch;
  limiterImpl = deps?.limiter ?? redisAnalyticsLimiter;
  sleepImpl =
    deps?.sleep ??
    ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
}

const NOT_ALLOWED_CODES = new Set([
  "INVALID_URL",
  "INVALID_SCHEME",
  "PORT_NOT_ALLOWED",
  "CREDENTIALS_IN_URL",
  "PRIVATE_IP_DETECTED",
]);

function errorOfStatus(status: number): AnalyticsClientError {
  if (status === 401 || status === 403) {
    return new AnalyticsClientError("The token was refused", "AUTH_ERROR");
  }
  if (status === 402) {
    return new AnalyticsClientError(
      "The plan does not include API access",
      "PLAN_REQUIRED",
    );
  }
  if (status === 404) {
    return new AnalyticsClientError(
      "Not found at the source",
      "PROPERTY_NOT_FOUND",
    );
  }
  if (status === 429) {
    return new AnalyticsClientError("Too many requests", "RATE_LIMIT");
  }
  return new AnalyticsClientError(
    `The source answered with status ${status}`,
    "QUERY_ERROR",
  );
}

function redirectError(
  result: SafeFetchResult,
  url: string,
): AnalyticsClientError {
  const location = result.headers.get("location");
  let targetHost: string | undefined;
  // Only the host is passed on: a path or query could carry anything.
  if (location && URL.canParse(location, url)) {
    targetHost = new URL(location, url).host;
  }
  return new AnalyticsClientError(
    "The address redirects elsewhere",
    "BASE_URL_REDIRECTS",
    targetHost,
  );
}

async function takeTurn(options: AnalyticsHttpOptions): Promise<void> {
  const { budget, maxWaitSeconds = 0 } = options;
  if (!budget) return;
  let waited = 0;
  for (;;) {
    let turn: { allowed: boolean; resetAt: number };
    try {
      turn = await limiterImpl(budget);
    } catch {
      throw new AnalyticsClientError(
        "Rate limit check failed: could not verify quota",
        "RATE_LIMIT",
      );
    }
    if (turn.allowed) return;
    const wait = Math.max(1, turn.resetAt - Math.floor(Date.now() / 1000));
    if (waited + wait > maxWaitSeconds) {
      throw new AnalyticsClientError(
        `Rate limit exceeded, reset in ${wait}s`,
        "RATE_LIMIT",
      );
    }
    waited += wait;
    await sleepImpl(wait * 1000);
  }
}

/**
 * How long to wait after a 429: `Retry-After` in seconds or as a date. Throws
 * if the source asks for longer than a request may wait.
 */
function retryAfterSeconds(
  headers: Headers,
  budget: AnalyticsRateLimit | undefined,
): number {
  const value = headers.get("retry-after")?.trim() ?? "";
  const asked = /^\d+$/.test(value)
    ? Number(value)
    : Math.ceil((Date.parse(value) - Date.now()) / 1000);
  if (!Number.isFinite(asked)) {
    return Math.min(
      budget?.windowSeconds ?? RETRY_AFTER_DEFAULT_SECONDS,
      RETRY_AFTER_MAX_SECONDS,
    );
  }
  if (asked > RETRY_AFTER_MAX_SECONDS) throw errorOfStatus(429);
  return Math.max(1, asked);
}

/** A client that answers with the parsed JSON of a successful request. */
export function createAnalyticsHttp(
  options: AnalyticsHttpOptions = {},
): AnalyticsHttp {
  let waitedFor429 = 0;
  return async function request({ url, headers, form, json }) {
    // `safeFetch` allows http; a token is never sent over it.
    if (!url.startsWith("https://")) {
      throw new AnalyticsClientError(
        "This address is not allowed",
        "BASE_URL_NOT_ALLOWED",
      );
    }
    const body = form
      ? new URLSearchParams(form).toString()
      : json === undefined
        ? undefined
        : JSON.stringify(json);
    const send = async () => {
      await takeTurn(options);
      return fetchImpl(url, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          accept: "application/json",
          ...(form
            ? { "content-type": "application/x-www-form-urlencoded" }
            : json === undefined
              ? {}
              : { "content-type": "application/json" }),
          ...headers,
        },
        ...(body === undefined ? {} : { body }),
        maxRedirects: 0,
        timeoutMs: ANALYTICS_HTTP_TIMEOUT_MS,
        maxBytes: ANALYTICS_HTTP_MAX_BYTES,
        readBody: () => true,
      });
    };

    let result = await send();
    // Once more after a 429: a long backfill would otherwise never get past it.
    if (result.finalStatus === 429) {
      const wait = retryAfterSeconds(result.headers, options.budget);
      if (waitedFor429 + wait > RETRY_AFTER_TOTAL_SECONDS) {
        throw errorOfStatus(429);
      }
      waitedFor429 += wait;
      await sleepImpl(wait * 1000);
      result = await send();
    }

    if (result.error) {
      if (NOT_ALLOWED_CODES.has(result.error.code)) {
        throw new AnalyticsClientError(
          "This address is not allowed",
          "BASE_URL_NOT_ALLOWED",
        );
      }
      throw new AnalyticsClientError(
        "The source could not be reached",
        "UNREACHABLE",
      );
    }
    const status = result.finalStatus ?? 0;
    if (status >= 300 && status < 400) throw redirectError(result, url);
    if (status >= 400 || status < 200) {
      throw options.mapStatus?.(status) ?? errorOfStatus(status);
    }
    if (result.truncated) {
      throw new AnalyticsClientError(
        "The answer of the source is too large",
        "TOO_LARGE",
      );
    }
    try {
      return JSON.parse(result.body?.toString("utf8") ?? "") as unknown;
    } catch {
      throw new AnalyticsClientError(
        "The source did not answer with JSON",
        "QUERY_ERROR",
      );
    }
  };
}
