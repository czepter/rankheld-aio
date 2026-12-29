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
  destroy: (error?: Error) => void;
};

type WebStreamLike = ReadableStream<Uint8Array>;

function isNodeReadable(value: unknown): value is NodeStreamLike {
  return (
    !!value &&
    typeof value === "object" &&
    typeof (value as NodeStreamLike).on === "function" &&
    typeof (value as NodeStreamLike).destroy === "function"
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

function readNodeStreamBounded(
  stream: NodeStreamLike,
  maxBytes: number,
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
        cleanup();
        stream.destroy();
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

function toBufferBounded(raw: unknown, maxBytes: number): Buffer {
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
    throw new PayloadTooLargeError();
  }
  return buf;
}

/**
 * Reads an HTTP request body with a hard byte ceiling regardless of whether
 * `Content-Length` is present (`Transfer-Encoding: chunked` is aborted as soon
 * as cumulative bytes exceed `maxBytes`, destroying the underlying stream).
 */
export async function readBoundedRawBody(
  event: H3Event,
  maxBytes: number,
): Promise<Buffer> {
  const declaredLength = contentLengthFromEvent(event);
  if (declaredLength !== null && declaredLength > maxBytes) {
    const req = event.node?.req;
    if (isNodeReadable(req)) {
      req.destroy();
    }
    throw new PayloadTooLargeError();
  }

  const cached = (event as { _requestBody?: unknown })._requestBody;
  if (
    Buffer.isBuffer(cached) ||
    cached instanceof Uint8Array ||
    typeof cached === "string"
  ) {
    return toBufferBounded(cached, maxBytes);
  }

  const webBody =
    (event as { web?: { request?: { body?: unknown } } }).web?.request?.body ??
    (event as { req?: { body?: unknown } }).req?.body;
  if (isWebReadable(webBody)) {
    return readWebStreamBounded(webBody, maxBytes);
  }

  const nodeReq = event.node?.req;
  if (isNodeReadable(nodeReq)) {
    return readNodeStreamBounded(nodeReq, maxBytes);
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
  return toBufferBounded(raw, maxBytes);
}
