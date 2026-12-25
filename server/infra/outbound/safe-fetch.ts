import {
  pinnedRequest,
  type Connect,
  type PinnedResponse,
} from "./pinned-request";
import {
  checkUrl,
  resolveAll,
  UrlValidationError,
  type Resolve,
} from "./url-policy";

/**
 * The one way the server fetches a URL that came from a user. Every hop is
 * checked and connected to the checked address; the HTTP client never follows a
 * redirect itself.
 */

export const DEFAULT_USER_AGENT = "RankHeld/1.0 (+https://rankheld.de)";
export const DEFAULT_MAX_REDIRECTS = 10;
export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_BYTES = 1024 * 1024;
export const SITEMAP_MAX_BYTES = 10 * 1024 * 1024;
/** RFC 9309 asks crawlers to read at least 500 KiB. */
export const ROBOTS_TXT_MAX_BYTES = 512 * 1024;

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
/** Answers after which a POST goes on as a GET, as browsers do. */
const REDIRECT_TO_GET_STATUS_CODES = new Set([301, 302, 303]);

export type SafeFetchHop = { url: string; status: number };

export type SafeFetchError = {
  /** A `UrlValidationError` code, or one of REDIRECT_LOOP,
   *  TOO_MANY_REDIRECTS, TIMEOUT, ABORTED, FETCH_FAILED. */
  code: string;
  message: string;
};

export type SafeFetchResult = {
  requestedUrl: string;
  /** One entry per answered request, in order. */
  hops: SafeFetchHop[];
  firstStatus: number | null;
  /** `null` when the chain ended before a final response arrived. */
  finalStatus: number | null;
  /** The last URL that answered; the requested URL when none did. */
  finalUrl: string;
  /** Headers of the final response; empty when there was none. */
  headers: Headers;
  /** Its `X-Robots-Tag` headers one by one, where the transport tells. */
  robotsTags: string[];
  contentType: string | null;
  /** `null` when the body was not read. */
  body: Buffer | null;
  bytesRead: number;
  truncated: boolean;
  /** Request start to response headers of the final hop. */
  responseTimeMs: number | null;
  error: SafeFetchError | null;
};

export type SafeFetchOptions = {
  /** 0 returns a redirect response as the final one, without an error. */
  maxRedirects?: number;
  /** For the whole call, all hops and the body included. */
  timeoutMs?: number;
  /** Counted after decompression. */
  maxBytes?: number;
  userAgent?: string;
  headers?: Record<string, string>;
  /** Default GET. */
  method?: "GET" | "POST";
  /**
   * Sent with a POST. A 301, 302 or 303 answer is followed as a GET without
   * it, a 307 or 308 as the same POST, unless it leads to another host, where
   * it is a GET without the body as well.
   */
  body?: string | Buffer;
  signal?: AbortSignal;
  readBody?: (response: {
    url: string;
    status: number;
    contentType: string | null;
  }) => boolean;
};

export type SafeFetch = (
  url: string,
  options?: SafeFetchOptions,
) => Promise<SafeFetchResult>;

export function isHtmlContentType(contentType: string | null): boolean {
  const type = contentType?.split(";", 1)[0]?.trim().toLowerCase();
  return type === "text/html" || type === "application/xhtml+xml";
}

/** Rejects with the signal's reason; DNS lookups take no signal of their own. */
function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    work
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", onAbort));
  });
}

async function readCapped(
  body: PinnedResponse["body"],
  maxBytes: number,
): Promise<{ body: Buffer; truncated: boolean }> {
  const chunks: Buffer[] = [];
  let received = 0;

  // Leaving the loop early destroys the stream and with it the socket.
  for await (const chunk of body) {
    const buffer = Buffer.from(chunk as Uint8Array);
    if (received + buffer.length > maxBytes) {
      chunks.push(buffer.subarray(0, maxBytes - received));
      return { body: Buffer.concat(chunks), truncated: true };
    }
    chunks.push(buffer);
    received += buffer.length;
  }

  return { body: Buffer.concat(chunks), truncated: false };
}

export function createSafeFetch({
  resolve = resolveAll,
  connect = pinnedRequest,
}: { resolve?: Resolve; connect?: Connect } = {}): SafeFetch {
  return async function safeFetch(requestedUrl, options = {}) {
    const {
      maxRedirects = DEFAULT_MAX_REDIRECTS,
      timeoutMs = DEFAULT_TIMEOUT_MS,
      maxBytes = DEFAULT_MAX_BYTES,
      userAgent = DEFAULT_USER_AGENT,
      readBody = ({ contentType }) => isHtmlContentType(contentType),
    } = options;

    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), timeoutMs);
    const signal = options.signal
      ? AbortSignal.any([timeout.signal, options.signal])
      : timeout.signal;

    const result: SafeFetchResult = {
      requestedUrl,
      hops: [],
      firstStatus: null,
      finalStatus: null,
      finalUrl: requestedUrl,
      headers: new Headers(),
      robotsTags: [],
      contentType: null,
      body: null,
      bytesRead: 0,
      truncated: false,
      responseTimeMs: null,
      error: null,
    };
    const fail = (code: string, message: string) => {
      result.error = { code, message };
      return result;
    };

    let open: PinnedResponse["body"] | undefined;

    try {
      const seen = new Set<string>();
      let target = requestedUrl;
      let method = options.method ?? "GET";
      let body =
        options.body === undefined ? undefined : Buffer.from(options.body);

      for (let followed = 0; ; followed++) {
        const { url, address } = await abortable(
          checkUrl(target, resolve),
          signal,
        );
        url.hash = "";
        if (seen.has(url.href)) {
          return fail("REDIRECT_LOOP", `Redirect loop at ${url.href}`);
        }
        seen.add(url.href);

        const startedAt = performance.now();
        const response = await abortable(
          connect(url, address, {
            method,
            headers: { "user-agent": userAgent, ...options.headers },
            ...(body && method === "POST" ? { body } : {}),
            signal,
          }),
          signal,
        );
        const responseTimeMs = Math.round(performance.now() - startedAt);
        open = response.body;
        // An error on a body nobody reads must not crash the process.
        open.on("error", () => {});

        // The first hop reports the URL as the caller spelled it.
        const hopUrl = followed === 0 ? requestedUrl : url.href;
        const { status } = response;
        result.hops.push({ url: hopUrl, status });
        result.firstStatus ??= status;
        result.finalUrl = hopUrl;

        let next: string | null = null;
        if (REDIRECT_STATUS_CODES.has(status) && maxRedirects > 0) {
          const location = response.headers.get("location");
          if (location && URL.canParse(location, url)) {
            next = new URL(location, url).href;
          }
        }

        if (next !== null) {
          open.destroy();
          if (followed >= maxRedirects) {
            result.finalStatus = status;
            return fail("TOO_MANY_REDIRECTS", "Too many redirects");
          }
          // A 301, 302 or 303 turns the POST into a GET. A 307 or 308 keeps it,
          // but only toward the same host: the body may carry a secret that
          // belongs to the host it was addressed to.
          if (
            method === "POST" &&
            (REDIRECT_TO_GET_STATUS_CODES.has(status) ||
              new URL(next).host !== url.host)
          ) {
            method = "GET";
            body = undefined;
          }
          target = next;
          continue;
        }

        result.finalStatus = status;
        result.headers = response.headers;
        result.robotsTags = response.robotsTags ?? [];
        result.contentType = response.headers.get("content-type");
        result.responseTimeMs = responseTimeMs;

        if (
          readBody({ url: hopUrl, status, contentType: result.contentType })
        ) {
          const read = await abortable(readCapped(open, maxBytes), signal);
          result.body = read.body;
          result.bytesRead = read.body.length;
          result.truncated = read.truncated;
        }

        return result;
      }
    } catch (error) {
      if (timeout.signal.aborted) {
        return fail("TIMEOUT", "Request timed out");
      }
      if (options.signal?.aborted) {
        return fail("ABORTED", "Request aborted");
      }
      if (error instanceof UrlValidationError) {
        return fail(error.code, error.message);
      }
      return fail(
        "FETCH_FAILED",
        error instanceof Error && error.message
          ? error.message
          : "Fetch failed",
      );
    } finally {
      clearTimeout(timer);
      open?.destroy();
    }
  };
}

export const safeFetch: SafeFetch = createSafeFetch();
