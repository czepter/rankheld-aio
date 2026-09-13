import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { pipeline, Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

/** Statuses a WHATWG `Response` must be constructed without a body. */
const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304]);

/**
 * A `lookup` that answers every hostname with the one IP `validateUrl`
 * already checked. The socket can therefore only ever connect to that IP —
 * a DNS answer that changes between validation and connect (DNS rebinding)
 * is never consulted.
 *
 * Node calls `lookup` with `{ all: true }` when it races address families
 * (`autoSelectFamily`, default since Node 20), so both callback shapes are
 * served.
 */
function pinnedLookup(ip: string): LookupFunction {
  const family = isIP(ip);
  return (_hostname, options, callback) => {
    if (options.all) {
      callback(null, [{ address: ip, family }]);
    } else {
      callback(null, ip, family);
    }
  };
}

function decoderFor(encoding: string | undefined) {
  if (encoding === "gzip" || encoding === "x-gzip") return createGunzip();
  if (encoding === "deflate") return createInflate();
  if (encoding === "br") return createBrotliDecompress();
  return null;
}

/**
 * `fetch`-shaped GET/POST that connects to `pinnedIp` instead of resolving
 * the URL's hostname. TLS SNI and certificate checks still use the hostname.
 *
 * This replaces the old post-hoc check of `response.socket.remoteAddress`:
 * Node's built-in `fetch` (undici) never exposes the socket, so that check
 * rejected every request — every sitemap crawl failed with "Unable to verify
 * response socket" and no page was ever recorded as in a sitemap.
 *
 * Redirects are never followed; callers that want them go through
 * `fetchWithRedirectValidation`, which re-validates every hop. `agent: false`
 * keeps a pooled keep-alive socket (connected for an earlier request, maybe to
 * another IP) from being reused past the pin.
 */
export function fetchPinned(
  urlString: string,
  pinnedIp: string,
  init: RequestInit = {},
): Promise<Response> {
  const url = new URL(urlString);
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;
  const headers = Object.fromEntries(new Headers(init.headers));
  headers["accept-encoding"] ??= "gzip, deflate, br";

  if (init.body != null && typeof init.body !== "string") {
    return Promise.reject(
      new TypeError("fetchPinned only supports string request bodies"),
    );
  }

  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: init.method ?? "GET",
        headers,
        lookup: pinnedLookup(pinnedIp),
        agent: false,
        signal: init.signal ?? undefined,
      },
      (res) => {
        try {
          const status = res.statusCode ?? 0;
          const responseHeaders = new Headers();
          for (const [name, value] of Object.entries(res.headers)) {
            if (value === undefined) continue;
            for (const item of [value].flat()) {
              responseHeaders.append(name, item);
            }
          }

          if (NULL_BODY_STATUSES.has(status)) {
            res.resume();
            resolve(
              new Response(null, {
                status,
                statusText: res.statusMessage,
                headers: responseHeaders,
              }),
            );
            return;
          }

          const decoder = decoderFor(res.headers["content-encoding"]);
          if (decoder) {
            responseHeaders.delete("content-encoding");
            responseHeaders.delete("content-length");
          }
          const body = decoder ? pipeline(res, decoder, () => {}) : res;

          resolve(
            new Response(Readable.toWeb(body) as ReadableStream, {
              status,
              statusText: res.statusMessage,
              headers: responseHeaders,
            }),
          );
        } catch (error) {
          res.destroy();
          reject(error);
        }
      },
    );

    req.on("error", reject);
    req.end(init.body ?? undefined);
  });
}
