import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { pipeline, Readable, type Transform } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

export type PinnedResponse = {
  status: number;
  headers: Headers;
  /** Each `X-Robots-Tag` header on its own; `headers` joins them. */
  robotsTags?: string[];
  /** Already decompressed. Destroying it closes the socket. */
  body: Readable;
};

export type Connect = (
  url: URL,
  pinnedIp: string,
  init: {
    method: string;
    headers: Record<string, string>;
    /** Sent as is, with a content-length. Only for methods that carry one. */
    body?: Buffer;
    signal: AbortSignal;
  },
) => Promise<PinnedResponse>;

/**
 * A `lookup` that answers every hostname with the one IP already checked. The
 * socket can therefore only ever connect to that IP: a DNS answer that changes
 * between validation and connect (DNS rebinding) is never consulted.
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

const DECODERS: Record<string, () => Transform> = {
  gzip: createGunzip,
  "x-gzip": createGunzip,
  deflate: createInflate,
  br: createBrotliDecompress,
};

const MAX_STACKED_ENCODINGS = 3;

/**
 * The body without its content encoding. An encoding we cannot undo fails the
 * read: compressed bytes handed on as text would look like an empty page.
 */
function decodedBody(res: IncomingMessage): Readable {
  const encodings = (res.headers["content-encoding"] ?? "")
    .toLowerCase()
    .split(",")
    .map((encoding) => encoding.trim())
    .filter((encoding) => encoding && encoding !== "identity");
  if (encodings.length === 0) return res;

  if (
    encodings.length > MAX_STACKED_ENCODINGS ||
    !encodings.every((encoding) => Object.hasOwn(DECODERS, encoding))
  ) {
    res.destroy();
    return new Readable({
      read() {
        this.destroy(new Error("Unsupported content encoding"));
      },
    });
  }

  // Listed in the order applied, so undone from the last one.
  return encodings.reduceRight<Readable>(
    (body, encoding) => pipeline(body, DECODERS[encoding]!(), () => {}),
    res,
  );
}

/**
 * One request to `pinnedIp` instead of whatever the URL's hostname resolves to now.
 * TLS SNI and certificate checks still use the hostname.
 *
 * Redirects are never followed. `agent: false` keeps a pooled keep-alive socket
 * (connected for an earlier request, maybe to another IP) from being reused past
 * the pin.
 */
export const pinnedRequest: Connect = (
  url,
  pinnedIp,
  { method, headers, body, signal },
) => {
  const request = url.protocol === "https:" ? httpsRequest : httpRequest;

  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method,
        headers: {
          "accept-encoding": "gzip, deflate, br",
          ...(body ? { "content-length": String(body.length) } : {}),
          ...headers,
        },
        lookup: pinnedLookup(pinnedIp),
        agent: false,
        signal,
      },
      (res) => {
        try {
          const responseHeaders = new Headers();
          for (const [name, value] of Object.entries(res.headers)) {
            if (value === undefined) continue;
            for (const item of [value].flat()) {
              responseHeaders.append(name, item);
            }
          }

          resolve({
            status: res.statusCode ?? 0,
            headers: responseHeaders,
            robotsTags: res.headersDistinct["x-robots-tag"],
            body: decodedBody(res),
          });
        } catch (error) {
          res.destroy();
          reject(error);
        }
      },
    );

    req.on("error", reject);
    req.end(body);
  });
};
