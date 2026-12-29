import type { Readable } from "node:stream";
import { readRawBody as h3ReadRawBody, type H3Event } from "h3";

/**
 * Thrown by `readBoundedRawBody` when either the declared `Content-Length` or
 * the actual streamed byte count exceeds the configured hard ceiling.
 */
export class PayloadTooLargeError extends Error {
  readonly statusCode = 413;

  constructor(message = "Payload too large") {
    super(message);
    this.name = "PayloadTooLargeError";
  }
}

type NodeStreamLike = Readable & {
  headers?: Record<string, string | string[] | undefined>;
  readableEnded?: boolean;
  pause: () => unknown;
};

type NodeResponseLike = {
  headersSent?: boolean;
  setHeader?: (name: string, value: string) => void;
};

type WebStreamLike = ReadableStream<Uint8Array>;

function isNodeReadable(value: unknown): value is NodeStreamLike {
  return (
    !!value &&
    typeof value === "object" &&
    typeof (value as NodeStreamLike).on === "function" &&
    typeof (value as NodeStreamLike).pause === "function"
  );
}

function isWebReadable(value: unknown): value is WebStreamLike {
  return (
    !!value &&
    typeof value === "object" &&
    typeof (value as WebStreamLike).getReader === "function"
  );
}

function contentLengthFromEvent(event: H3Event): number | null {
  const nodeHeader = event.node?.req?.headers?.["content-length"];
  const raw = Array.isArray(nodeHeader)
    ? nodeHeader[0]
    : (nodeHeader ??
      (
        event as { headers?: { get?: (k: string) => string | null } }
      ).headers?.get?.("content-length") ??
      undefined);
  if (raw === undefined || raw === null || raw === "") return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * Signals the HTTP server to close the connection cleanly after sending the
 * 413 response. Unlike `req.destroy()` — which tears down the TCP socket before
 * the response is written, causing ECONNRESET / 503 — pausing `req` plus
 * `Connection: close` stops buffering immediately while letting the 413 flush.
 */
function closeAfterResponse(event: H3Event): void {
  const res = event.node?.res as NodeResponseLike | undefined;
  if (res && !res.headersSent && typeof res.setHeader === "function") {
    res.setHeader("connection", "close");
  }
}

function readNodeStreamBounded(
  stream: NodeStreamLike,
  maxBytes: number,
  onOverflow: () => void,
): Promise<Buffer> {
  if (stream.readableEnded) {
    return Promise.resolve(Buffer.alloc(0));
  }
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const cleanup = () => {
      stream.off("data", onData);
      stream.off("end", onEnd);
      stream.off("error", onError);
      stream.off("aborted", onAborted);
      stream.off("close", onClose);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onData = (chunk: Buffer | Uint8Array | string) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk)
        ? chunk
        : typeof chunk === "string"
          ? Buffer.from(chunk, "utf8")
          : Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      total += buf.length;
      if (total > maxBytes) {
        settled = true;
        chunks.length = 0;
        cleanup();
        stream.pause();
        onOverflow();
        reject(new PayloadTooLargeError());
        return;
      }
      chunks.push(buf);
    };

    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(Buffer.concat(chunks, total));
    };

    const onError = (err: Error) => fail(err);
    const onAborted = () => fail(new Error("Request stream aborted"));
    const onClose = () => {
      if (!settled) {
        settled = true;
        cleanup();
        resolve(Buffer.concat(chunks, total));
      }
    };

    stream.on("data", onData);
    stream.on("end", onEnd);
    stream.on("error", onError);
    stream.on("aborted", onAborted);
    stream.on("close", onClose);
  });
}

async function readWebStreamBounded(
  stream: WebStreamLike,
  maxBytes: number,
  onOverflow: () => void,
): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
      total += buf.length;
      if (total > maxBytes) {
        chunks.length = 0;
        onOverflow();
        await reader.cancel().catch(() => {});
        throw new PayloadTooLargeError();
      }
      chunks.push(buf);
    }
    return Buffer.concat(chunks, total);
  } finally {
    reader.releaseLock();
  }
}

function toBufferBounded(
  raw: unknown,
  maxBytes: number,
  onOverflow: () => void,
): Buffer {
  let buf: Buffer;
  if (raw === undefined || raw === null) {
    buf = Buffer.alloc(0);
  } else if (Buffer.isBuffer(raw)) {
    buf = raw;
  } else if (raw instanceof Uint8Array) {
    buf = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  } else if (typeof raw === "string") {
    buf = Buffer.from(raw, "utf8");
  } else {
    buf = Buffer.alloc(0);
  }
  if (buf.length > maxBytes) {
    onOverflow();
    throw new PayloadTooLargeError();
  }
  return buf;
}

/**
 * Reads an HTTP request body with a hard byte ceiling regardless of whether
 * `Content-Length` is present. When `maxBytes` is exceeded, reading pauses
 * immediately and `Connection: close` is set so the 413 response can flush
 * cleanly without destroying the socket prematurely.
 */
export async function readBoundedRawBody(
  event: H3Event,
  maxBytes: number,
): Promise<Buffer> {
  const onOverflow = () => closeAfterResponse(event);

  const declaredLength = contentLengthFromEvent(event);
  if (declaredLength !== null && declaredLength > maxBytes) {
    const req = event.node?.req;
    if (isNodeReadable(req)) {
      req.pause();
    }
    onOverflow();
    throw new PayloadTooLargeError();
  }

  const cached = (event as { _requestBody?: unknown })._requestBody;
  if (
    Buffer.isBuffer(cached) ||
    cached instanceof Uint8Array ||
    typeof cached === "string"
  ) {
    return toBufferBounded(cached, maxBytes, onOverflow);
  }

  // Prefer the Node stream on Node runtimes so overflow pauses the stream and
  // sets `Connection: close` cleanly without tearing down the TCP socket.
  const nodeReq = event.node?.req;
  if (isNodeReadable(nodeReq)) {
    return readNodeStreamBounded(nodeReq, maxBytes, onOverflow);
  }

  const webBody =
    (event as { web?: { request?: { body?: unknown } } }).web?.request?.body ??
    (event as { req?: { body?: unknown } }).req?.body;
  if (isWebReadable(webBody)) {
    return readWebStreamBounded(webBody, maxBytes, onOverflow);
  }

  // Fallback for synthetic test events without an underlying stream.
  const globalReader = (
    globalThis as {
      readRawBody?: (e: H3Event, encoding?: false | "utf8") => Promise<unknown>;
    }
  ).readRawBody;
  const raw =
    typeof globalReader === "function"
      ? await globalReader(event, false)
      : await h3ReadRawBody(event, false);
  return toBufferBounded(raw, maxBytes, onOverflow);
}

function contentTypeFromEvent(event: H3Event): string {
  const nodeHeader = event.node?.req?.headers?.["content-type"];
  const raw = Array.isArray(nodeHeader)
    ? nodeHeader[0]
    : (nodeHeader ??
      (
        event as { headers?: { get?: (k: string) => string | null } }
      ).headers?.get?.("content-type") ??
      "");
  return (raw ?? "").toLowerCase();
}

/**
 * Reads a bounded request body and parses either
 * `application/x-www-form-urlencoded` (RFC 6749 OAuth token/revoke standard)
 * or JSON object payloads, returning `{}` for empty or non-object bodies.
 */
export async function readBoundedFormOrJsonBody(
  event: H3Event,
  maxBytes: number,
): Promise<Record<string, unknown>> {
  const buf = await readBoundedRawBody(event, maxBytes);
  const text = buf.toString("utf8").trim();
  if (!text) return {};

  const contentType = contentTypeFromEvent(event);
  if (contentType.includes("application/x-www-form-urlencoded")) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of new URLSearchParams(text)) {
      out[k] = v;
    }
    return out;
  }

  if (contentType.includes("application/json") || text.startsWith("{")) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return {};
    } catch {
      return {};
    }
  }

  if (text.includes("=")) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of new URLSearchParams(text)) {
      out[k] = v;
    }
    return out;
  }

  return {};
}
