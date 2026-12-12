/**
 * The only place that holds DataForSEO credentials and sends requests to it.
 *
 * The queue path (`server/workers/lib/serp/dataforseo.ts`) and the live path
 * (the provider gateway, `server/services/provider/`) both send through
 * `dataForSeoRequest`, so "is the provider configured" has one answer and one
 * timeout policy. Credentials come from the environment because the worker
 * runs as a standalone bundle without Nuxt runtimeConfig.
 *
 * This module knows nothing about services or the database (it sits in
 * `server/infra`). It throws `DataForSeoTransportError`; the callers translate
 * that into `ProviderError` (`server/services/provider/errors.ts`).
 */

export type DataForSeoConfig = {
  login: string;
  password: string;
  baseUrl: string;
};

export type DataForSeoMethod = "GET" | "POST";

export type DataForSeoRequestOptions = {
  /** Aborts the request after this many ms. Default per method, see below. */
  timeoutMs?: number;
};

/** Live and read calls: the answer is waited for, so the wait is bounded. */
export const DATAFORSEO_LIVE_TIMEOUT_MS = 30_000;
/**
 * `task_post` can carry up to 100 tasks and is slower to acknowledge. Before
 * the gateway the queue path called plain `fetch` with no timeout of its own
 * (undici's default of 5 minutes applied), so every successful post ended
 * eventually. 3 minutes keeps a slow but successful acknowledgement inside the
 * bound, while a hung connection still ends well before the job's lock and the
 * next scheduled run. A timeout here is booked as possibly billed, so too short
 * a value would turn slow successes into paid-but-unconfirmed batches.
 */
export const DATAFORSEO_TASK_POST_TIMEOUT_MS = 180_000;

export type DataForSeoTransportErrorKind =
  /** Login or password missing; nothing was sent. */
  | "not_configured"
  /** No answer within the timeout. The request may still have been billed. */
  | "timeout"
  /**
   * The connection failed before the request was sent (refused, DNS, connect
   * timeout). Cannot have been billed; the only failure that is safe to repeat.
   */
  | "connection"
  /**
   * The connection broke after the request may have been sent (reset, closed
   * early, broken body). The provider may have processed and billed it.
   */
  | "connection_lost"
  /** The provider answered with an HTTP error status. */
  | "http";

export class DataForSeoTransportError extends Error {
  constructor(
    readonly kind: DataForSeoTransportErrorKind,
    message: string,
    /** HTTP status, for `kind: "http"`. */
    readonly httpStatus: number | null = null,
    readonly path: string | null = null,
  ) {
    super(message);
    this.name = "DataForSeoTransportError";
  }
}

export function readDataForSeoConfig(): DataForSeoConfig {
  return {
    login: process.env.DATAFORSEO_LOGIN ?? "",
    password: process.env.DATAFORSEO_PASSWORD ?? "",
    baseUrl: process.env.DATAFORSEO_BASE_URL ?? "https://api.dataforseo.com",
  };
}

/** Login and password both non-empty. */
export function isDataForSeoConfigured(
  config: Pick<DataForSeoConfig, "login" | "password"> = readDataForSeoConfig(),
): boolean {
  return config.login.trim() !== "" && config.password.trim() !== "";
}

function authHeader(config: DataForSeoConfig): string {
  return `Basic ${Buffer.from(`${config.login}:${config.password}`).toString("base64")}`;
}

/** What a transport hands back: the HTTP status and the parsed JSON body. */
export type DataForSeoRawResponse = { status: number; json: unknown };

export type DataForSeoTransport = (request: {
  method: DataForSeoMethod;
  url: string;
  headers: Record<string, string>;
  body: string | undefined;
  signal: AbortSignal;
}) => Promise<DataForSeoRawResponse>;

const fetchTransport: DataForSeoTransport = async (request) => {
  const response = await fetch(request.url, {
    method: request.method,
    headers: request.headers,
    body: request.body,
    signal: request.signal,
  });
  let json: unknown = null;
  try {
    json = await response.json();
  } catch (error) {
    // A body that could not be read because the request timed out or the
    // connection broke is a failure, not an empty answer: the provider has
    // already processed the request. Only a body that is not JSON is
    // reported by status alone.
    if (isAbort(error) || request.signal.aborted) throw error;
    if (!(error instanceof SyntaxError)) throw error;
  }
  return { status: response.status, json };
};

let transport: DataForSeoTransport = fetchTransport;

/**
 * Test seam: swaps the function that actually touches the network. Tests pass a
 * fake that records its calls (no test makes a paid request); `null` restores
 * the real one. Never called from production code.
 */
export function setDataForSeoTransport(next: DataForSeoTransport | null): void {
  transport = next ?? fetchTransport;
}

/**
 * Error codes that mean the request never left this machine. Everything else
 * that goes wrong on the wire may have reached the provider.
 */
const PRE_SEND_CODES = [
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
  "ERR_INVALID_URL",
];

/** True only for a failure that happened before the request was sent. */
export function isPreSendFailure(error: unknown): boolean {
  const seen: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    if (typeof current === "object") {
      const { code, message, cause } = current as {
        code?: unknown;
        message?: unknown;
        cause?: unknown;
      };
      if (typeof code === "string") seen.push(code);
      if (typeof message === "string") seen.push(message);
      current = cause;
    } else {
      current = null;
    }
  }
  return seen.some((text) =>
    PRE_SEND_CODES.some((code) => text.includes(code)),
  );
}

function isAbort(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    ((error as { name?: unknown }).name === "AbortError" ||
      (error as { name?: unknown }).name === "TimeoutError")
  );
}

/**
 * Sends one request and returns the parsed JSON body.
 *
 * - No credentials: throws `not_configured` without sending anything.
 * - Timeout: throws `timeout`. Never retried by anything; a request that timed
 *   out may still be billed.
 * - Failure before the request was sent: `connection` (safe to repeat).
 * - Failure after it may have been sent: `connection_lost` (never repeat).
 * - HTTP status >= 400: `http`, with the status.
 *
 * The provider also reports errors inside a 200 response (`status_code` in the
 * body); reading that is the caller's job, because only the caller knows which
 * codes are acceptable for its endpoint.
 */
export async function dataForSeoRequest(
  method: DataForSeoMethod,
  path: string,
  body?: unknown,
  options: DataForSeoRequestOptions = {},
  config: DataForSeoConfig = readDataForSeoConfig(),
): Promise<unknown> {
  if (!isDataForSeoConfigured(config)) {
    throw new DataForSeoTransportError(
      "not_configured",
      "DataForSEO credentials are not configured",
      null,
      path,
    );
  }

  const timeoutMs =
    options.timeoutMs ??
    (path.endsWith("/task_post")
      ? DATAFORSEO_TASK_POST_TIMEOUT_MS
      : DATAFORSEO_LIVE_TIMEOUT_MS);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await transport({
      method,
      url: `${config.baseUrl}${path}`,
      headers: {
        Authorization: authHeader(config),
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    if (response.status >= 400) {
      throw new DataForSeoTransportError(
        "http",
        `DataForSEO ${path} failed: HTTP ${response.status}`,
        response.status,
        path,
      );
    }
    if (response.json === null || response.json === undefined) {
      // A 2xx answer that is not JSON: the provider processed the request, and
      // what it did with it is unknown. Treated like a connection that broke
      // after sending, never as "nothing happened".
      throw new DataForSeoTransportError(
        "connection_lost",
        `DataForSEO ${path} answered ${response.status} with a body that is not JSON`,
        response.status,
        path,
      );
    }
    return response.json;
  } catch (error) {
    if (error instanceof DataForSeoTransportError) throw error;
    if (isAbort(error) || controller.signal.aborted) {
      throw new DataForSeoTransportError(
        "timeout",
        `DataForSEO ${path} timed out after ${timeoutMs} ms`,
        null,
        path,
      );
    }
    throw new DataForSeoTransportError(
      isPreSendFailure(error) ? "connection" : "connection_lost",
      `DataForSEO ${path} connection failed: ${error instanceof Error ? error.message : String(error)}`,
      null,
      path,
    );
  } finally {
    clearTimeout(timer);
  }
}
