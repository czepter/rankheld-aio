import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";

import { PayloadTooLargeError, readBoundedRawBody } from "../read-bounded-body";

function makeChunkedEvent(
  stream: PassThrough,
  headers: Record<string, string> = {},
) {
  return {
    node: {
      req: Object.assign(stream, { headers }),
    },
  } as never;
}

describe("readBoundedRawBody", () => {
  it("reads a chunked stream without Content-Length when within the limit", async () => {
    const stream = new PassThrough();
    const event = makeChunkedEvent(stream, { "transfer-encoding": "chunked" });

    const promise = readBoundedRawBody(event, 1024);
    stream.write(Buffer.from('{"hello":'));
    stream.end(Buffer.from('"world"}'));

    const buf = await promise;
    expect(buf.toString("utf8")).toBe('{"hello":"world"}');
  });

  it("aborts and destroys a chunked stream without Content-Length immediately when exceeding maxBytes", async () => {
    const stream = new PassThrough();
    const event = makeChunkedEvent(stream, { "transfer-encoding": "chunked" });

    const promise = readBoundedRawBody(event, 16 * 1024);
    // Feed 5 x 4 KiB chunks = 20 KiB without Content-Length
    for (let i = 0; i < 5; i++) {
      if (!stream.destroyed) {
        stream.write(Buffer.alloc(4 * 1024, 0x61));
      }
    }
    if (!stream.destroyed) stream.end();

    await expect(promise).rejects.toBeInstanceOf(PayloadTooLargeError);
    expect(stream.destroyed).toBe(true);
  });

  it("rejects immediately when Content-Length exceeds maxBytes without reading the stream", async () => {
    const stream = new PassThrough();
    const event = makeChunkedEvent(stream, {
      "content-length": String(20 * 1024),
    });

    await expect(readBoundedRawBody(event, 16 * 1024)).rejects.toMatchObject({
      statusCode: 413,
    });
  });
});
