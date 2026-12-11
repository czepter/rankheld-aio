import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import { brotliCompressSync, gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { pinnedRequest } from "../pinned-request";

// A real HTTP server on loopback, no mocks: this is the one place the pinned
// connection is exercised end to end.
let server: Server;
let port: number;
const hostHeaders: string[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    hostHeaders.push(req.headers.host ?? "");
    if (req.url === "/gzip") {
      res.writeHead(200, { "content-encoding": "gzip" });
      res.end(gzipSync("<urlset/>"));
    } else if (req.url === "/uppercase") {
      res.writeHead(200, { "content-encoding": "GZIP" });
      res.end(gzipSync("<urlset/>"));
    } else if (req.url === "/stacked") {
      res.writeHead(200, { "content-encoding": "gzip, br" });
      res.end(brotliCompressSync(gzipSync("<urlset/>")));
    } else if (req.url === "/unknown") {
      res.writeHead(200, { "content-encoding": "zstd" });
      res.end("not text");
    } else if (req.url === "/redirect") {
      res.writeHead(302, { location: "http://169.254.169.254/" });
      res.end("moved");
    } else {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(`hello ${req.headers["user-agent"]}`);
    }
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const get = (path: string, ip = "127.0.0.1") =>
  pinnedRequest(new URL(`http://pinned.invalid:${port}${path}`), ip, {
    method: "GET",
    headers: { "user-agent": "Test/1" },
    signal: AbortSignal.timeout(2000),
  });

describe("pinnedRequest", () => {
  it("connects to the pinned IP without resolving the hostname", async () => {
    const response = await get("/");

    expect(response.status).toBe(200);
    await expect(text(response.body)).resolves.toBe("hello Test/1");
    expect(hostHeaders.at(-1)).toBe(`pinned.invalid:${port}`);
  });

  it("does not fall back to DNS when the pinned IP refuses", async () => {
    await expect(get("/", "127.0.0.2")).rejects.toThrow();
  });

  it.each(["/gzip", "/uppercase", "/stacked"])(
    "decompresses %s",
    async (path) => {
      const response = await get(path);

      await expect(text(response.body)).resolves.toBe("<urlset/>");
    },
  );

  it("fails the read of an encoding it cannot undo", async () => {
    const response = await get("/unknown");

    expect(response.status).toBe(200);
    await expect(text(response.body)).rejects.toThrow(
      "Unsupported content encoding",
    );
  });

  it("returns a redirect instead of following it", async () => {
    const response = await get("/redirect");

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("http://169.254.169.254/");
    response.body.destroy();
  });
});
