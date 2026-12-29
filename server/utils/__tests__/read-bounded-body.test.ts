import http from "node:http";
import type { AddressInfo } from "node:net";
import { PassThrough } from "node:stream";
import { createApp, eventHandler, setResponseStatus, toNodeListener } from "h3";
import { describe, expect, it } from "vitest";

import { PayloadTooLargeError, readBoundedRawBody } from "../read-bounded-body";

function makeChunkedEvent(
  stream: PassThrough,
  headers: Record<string, string> = {},
) {
  return {
    node: {
      req: Object.assign(stream, { headers }),
      res: {
        headersSent: false,
        setHeader: () => {},
      },
    },
  } as never;
}

async function withHttpServer(
  maxBytes: number,
  run: (port: number) => Promise<void>,
) {
  const app = createApp();
  app.use(
    eventHandler(async (event) => {
      try {
        const body = await readBoundedRawBody(event, maxBytes);
        return { ok: true, bytes: body.length };
      } catch (error) {
        if (error instanceof PayloadTooLargeError) {
          setResponseStatus(event, 413);
          return {
            error: "invalid_request",
            error_description: "Payload too large",
          };
        }
        throw error;
      }
    }),
  );

  const server = http.createServer(toNodeListener(app));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await run(port);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function sendHttpRequest(options: {
  port: number;
  headers?: Record<string, string>;
  chunks: Buffer[];
}): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      fn();
    };

    const req = http.request(
      {
        host: "127.0.0.1",
        port: options.port,
        method: "POST",
        path: "/",
        headers: options.headers,
      },
      (res) => {
        const respChunks: Buffer[] = [];
        res.on("data", (c: Buffer) => respChunks.push(c));
        res.on("end", () => {
          done(() =>
            resolve({
              statusCode: res.statusCode ?? 0,
              body: Buffer.concat(respChunks).toString("utf8"),
            }),
          );
        });
        res.on("error", (err) => done(() => reject(err)));
      },
    );

    req.on("error", (err) => {
      // If the server already sent 413 and closed the connection while we were
      // still pushing body chunks, the response event handles resolution; only
      // fail if no response ever arrives.
      if (!settled) {
        setTimeout(() => {
          done(() => reject(err));
        }, 50);
      }
    });

    (async () => {
      for (const chunk of options.chunks) {
        if (settled || req.destroyed) break;
        const ok = req.write(chunk);
        if (!ok && !settled && !req.destroyed) {
          await new Promise<void>((r) => req.once("drain", r));
        }
      }
      if (!req.destroyed) req.end();
    })();
  });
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

  it("aborts a chunked stream without Content-Length immediately when exceeding maxBytes", async () => {
    const stream = new PassThrough();
    const event = makeChunkedEvent(stream, { "transfer-encoding": "chunked" });

    const promise = readBoundedRawBody(event, 16 * 1024);
    for (let i = 0; i < 5; i++) {
      stream.write(Buffer.alloc(4 * 1024, 0x61));
    }
    stream.end();

    await expect(promise).rejects.toBeInstanceOf(PayloadTooLargeError);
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

  it("delivers HTTP 413 (not ECONNRESET/503) over a real Node HTTP server for oversized Content-Length", async () => {
    await withHttpServer(16 * 1024, async (port) => {
      const payload = Buffer.alloc(24 * 1024, 0x61);
      const res = await sendHttpRequest({
        port,
        headers: {
          "content-type": "application/json",
          "content-length": String(payload.length),
        },
        chunks: [payload],
      });

      expect(res.statusCode).toBe(413);
      expect(JSON.parse(res.body)).toMatchObject({
        error: "invalid_request",
      });
    });
  });

  it("delivers HTTP 413 (not ECONNRESET/503) over a real Node HTTP server for oversized chunked 16 KiB body", async () => {
    await withHttpServer(16 * 1024, async (port) => {
      const chunks = Array.from({ length: 8 }, () =>
        Buffer.alloc(4 * 1024, 0x62),
      );
      const res = await sendHttpRequest({
        port,
        headers: {
          "content-type": "application/json",
          "transfer-encoding": "chunked",
        },
        chunks,
      });

      expect(res.statusCode).toBe(413);
      expect(JSON.parse(res.body)).toMatchObject({
        error: "invalid_request",
      });
    });
  });

  it("delivers HTTP 413 (not ECONNRESET/503) over a real Node HTTP server for oversized chunked 16 MiB postback body", async () => {
    await withHttpServer(16 * 1024 * 1024, async (port) => {
      const oneMiB = Buffer.alloc(1024 * 1024, 0x7b);
      const chunks = Array.from({ length: 18 }, () => oneMiB);
      const res = await sendHttpRequest({
        port,
        headers: {
          "content-type": "application/json",
          "transfer-encoding": "chunked",
        },
        chunks,
      });

      expect(res.statusCode).toBe(413);
    });
  });

  it("returns 200 with full body for a valid chunked request within the limit over a real Node HTTP server", async () => {
    await withHttpServer(16 * 1024, async (port) => {
      const res = await sendHttpRequest({
        port,
        headers: {
          "content-type": "application/json",
          "transfer-encoding": "chunked",
        },
        chunks: [Buffer.from('{"client_name":'), Buffer.from('"Claude"}')],
      });

      expect(res.statusCode).toBe(200);
      expect(JSON.parse(res.body)).toEqual({ ok: true, bytes: 24 });
    });
  });
});
