import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fetchPinned } from "../pinned-fetch";

// A real HTTP server on loopback, no mocks: this is the one place the pinned
// connection is exercised end to end. Regression guard for the old socket
// check, which passed mocked tests and rejected every real request.
let server: Server;
let port: number;
const hostHeaders: string[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    hostHeaders.push(req.headers.host ?? "");
    if (req.url === "/gzip") {
      res.writeHead(200, { "content-encoding": "gzip" });
      res.end(gzipSync("<urlset/>"));
    } else if (req.url === "/redirect") {
      res.writeHead(302, { location: "http://169.254.169.254/" });
      res.end("moved");
    } else if (req.url === "/empty") {
      res.writeHead(204);
      res.end();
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

describe("fetchPinned", () => {
  it("connects to the pinned IP without resolving the hostname", async () => {
    const response = await fetchPinned(
      `http://rebind.invalid:${port}/`,
      "127.0.0.1",
      { headers: { "User-Agent": "RankHeld/1.0" } },
    );

    expect(response.ok).toBe(true);
    await expect(response.text()).resolves.toBe("hello RankHeld/1.0");
    // The Host header still names the URL's hostname, not the IP.
    expect(hostHeaders).toContain(`rebind.invalid:${port}`);
  });

  it("ignores what the hostname resolves to when pinned elsewhere", async () => {
    // `localhost` resolves to the server; the pin must win, so this fails.
    await expect(
      fetchPinned(`http://localhost:${port}/`, "127.0.0.2", {
        signal: AbortSignal.timeout(2000),
      }),
    ).rejects.toThrow();
  });

  it("decodes a gzip body like fetch does", async () => {
    const response = await fetchPinned(
      `http://site.test:${port}/gzip`,
      "127.0.0.1",
    );

    await expect(response.text()).resolves.toBe("<urlset/>");
    expect(response.headers.get("content-encoding")).toBeNull();
  });

  it("returns a redirect instead of following it", async () => {
    const response = await fetchPinned(
      `http://site.test:${port}/redirect`,
      "127.0.0.1",
    );

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("http://169.254.169.254/");
  });

  it("builds a body-less response for 204", async () => {
    const response = await fetchPinned(
      `http://site.test:${port}/empty`,
      "127.0.0.1",
    );

    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
  });
});
