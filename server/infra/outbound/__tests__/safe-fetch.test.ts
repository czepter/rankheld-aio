import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { pinnedRequest, type Connect } from "../pinned-request";
import { createSafeFetch } from "../safe-fetch";

// A real HTTP server on loopback. The address policy cannot be switched off, so
// the fake `connect` redirects the socket there after the policy has run.
let server: Server;
let port: number;
const requests: Array<{ url: string; host: string; agent: string }> = [];
/** Every request with a method other than GET, with the body it carried. */
const sent: Array<{
  method: string;
  url: string;
  body: string;
  contentLength: string | undefined;
  contentType: string | undefined;
}> = [];

const MB = 1024 * 1024;

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = req.url ?? "/";
    if (req.method !== "GET") {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        sent.push({
          method: req.method ?? "",
          url,
          body: Buffer.concat(chunks).toString("utf8"),
          contentLength: req.headers["content-length"],
          contentType: req.headers["content-type"],
        });
        if (url === "/post-301") {
          res.writeHead(301, { location: "/after" });
        } else if (url === "/post-307") {
          res.writeHead(307, { location: "/after-post" });
        } else if (url === "/post-307-away") {
          res.writeHead(307, { location: "http://other.test/after-post" });
        } else {
          res.writeHead(200, { "content-type": "text/plain" });
          res.write("posted");
        }
        res.end();
      });
      return;
    }
    requests.push({
      url,
      host: req.headers.host ?? "",
      agent: req.headers["user-agent"] ?? "",
    });
    const html = { "content-type": "text/html; charset=utf-8" };

    if (url === "/big") {
      res.writeHead(200, html);
      res.end(Buffer.alloc(3 * MB, "a"));
    } else if (url === "/bomb") {
      res.writeHead(200, { ...html, "content-encoding": "gzip" });
      res.end(gzipSync(Buffer.alloc(8 * MB, "a")));
    } else if (url === "/exact") {
      res.writeHead(200, html);
      res.end(Buffer.alloc(10, "a"));
    } else if (url === "/text") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("plain");
    } else if (url === "/moved") {
      res.writeHead(301, { location: "/gone" });
      res.end("secret redirect body");
    } else if (url === "/gone") {
      res.writeHead(404, html);
      res.end("<title>Not found</title>");
    } else if (url === "/to-internal") {
      res.writeHead(302, { location: "http://internal.test/" });
      res.end("secret redirect body");
    } else if (url.startsWith("/to-host/")) {
      res.writeHead(302, { location: `http://${url.slice(9)}.test/` });
      res.end("secret redirect body");
    } else if (url === "/multi-1") {
      res.writeHead(302, { location: "http://hop2.test/multi-2" });
      res.end();
    } else if (url === "/loop-a") {
      res.writeHead(302, { location: "/loop-b" });
      res.end();
    } else if (url === "/loop-b") {
      res.writeHead(302, { location: "/loop-a" });
      res.end();
    } else if (url.startsWith("/chain/")) {
      const n = Number(url.slice("/chain/".length));
      res.writeHead(302, { location: `/chain/${n + 1}` });
      res.end();
    } else if (url === "/no-location") {
      res.writeHead(302);
      res.end();
    } else if (url === "/robots-tags") {
      res.writeHead(200, { ...html, "x-robots-tag": ["noindex", "nofollow"] });
      res.end("ok");
    } else if (url === "/stall") {
      res.writeHead(200, html);
      res.write("start");
    } else if (url === "/silent") {
      // never answers
    } else {
      res.writeHead(200, html);
      res.end("<title>Hello</title>");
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

beforeEach(() => {
  requests.length = 0;
  sent.length = 0;
});

const pinnedTo: string[] = [];
const toLoopback: Connect = (url, ip, init) => {
  pinnedTo.push(ip);
  const local = new URL(url);
  local.protocol = "http:";
  local.port = String(port);
  return pinnedRequest(local, "127.0.0.1", init);
};

const PUBLIC_IP = "93.184.216.34";
const INTERNAL_HOSTS: Record<string, string> = {
  "internal.test": "10.0.0.5",
  "metadata.test": "169.254.169.254",
  "loopback.test": "127.0.0.1",
  "mapped.test": "::ffff:7f00:1",
};
const resolve = vi.fn(async (hostname: string) => [
  INTERNAL_HOSTS[hostname] ?? PUBLIC_IP,
]);
const safeFetch = createSafeFetch({ resolve, connect: toLoopback });

describe("safeFetch", () => {
  beforeEach(() => {
    pinnedTo.length = 0;
    resolve.mockClear();
  });

  it("reads an HTML page and reports the response", async () => {
    const result = await safeFetch("http://site.test/");

    expect(result).toMatchObject({
      requestedUrl: "http://site.test/",
      finalUrl: "http://site.test/",
      hops: [{ url: "http://site.test/", status: 200 }],
      firstStatus: 200,
      finalStatus: 200,
      contentType: "text/html; charset=utf-8",
      truncated: false,
      error: null,
    });
    expect(result.body?.toString()).toBe("<title>Hello</title>");
    expect(result.bytesRead).toBe(20);
    expect(result.responseTimeMs).toBeGreaterThanOrEqual(0);
    expect(requests[0]?.agent).toBe("RankHeld/1.0 (+https://rankheld.io)");
  });

  it("records every hop of a chain with its status", async () => {
    const result = await safeFetch("http://site.test/moved");

    expect(result.hops).toEqual([
      { url: "http://site.test/moved", status: 301 },
      { url: "http://site.test/gone", status: 404 },
    ]);
    expect(result).toMatchObject({
      firstStatus: 301,
      finalStatus: 404,
      finalUrl: "http://site.test/gone",
      error: null,
    });
  });

  it("refuses a private redirect target without returning the first body", async () => {
    const result = await safeFetch("http://site.test/to-internal", {
      readBody: () => true,
    });

    expect(result.error?.code).toBe("PRIVATE_IP_DETECTED");
    expect(result).toMatchObject({
      firstStatus: 302,
      finalStatus: null,
      finalUrl: "http://site.test/to-internal",
      body: null,
    });
    expect(requests).toHaveLength(1);
  });

  it.each(["metadata", "loopback", "mapped"])(
    "refuses a redirect to a host resolving to %s without a second request",
    async (target) => {
      const result = await safeFetch(`http://site.test/to-host/${target}`, {
        readBody: () => true,
      });

      expect(result.error?.code).toBe("PRIVATE_IP_DETECTED");
      expect(result.body).toBeNull();
      expect(requests).toHaveLength(1);
      expect(pinnedTo).toEqual([PUBLIC_IP]);
    },
  );

  it.each([
    ["http://example.test:8080/", "PORT_NOT_ALLOWED"],
    ["ftp://example.test/", "INVALID_SCHEME"],
    ["http://user:pw@example.test/", "CREDENTIALS_IN_URL"],
    ["not a url", "INVALID_URL"],
    ["http://127.0.0.1/", "PRIVATE_IP_DETECTED"],
    ["http://2130706433/", "PRIVATE_IP_DETECTED"],
    ["http://[::1]/", "PRIVATE_IP_DETECTED"],
    ["http://[::ffff:7f00:1]/", "PRIVATE_IP_DETECTED"],
  ])("refuses %s without a connection", async (url, code) => {
    const result = await safeFetch(url);

    expect(result.error?.code).toBe(code);
    expect(result.firstStatus).toBeNull();
    expect(pinnedTo).toEqual([]);
  });

  it("refuses a host when any of its addresses is internal", async () => {
    const mixed = createSafeFetch({
      resolve: async () => [PUBLIC_IP, "169.254.169.254"],
      connect: toLoopback,
    });

    const result = await mixed("http://mixed.test/");

    expect(result.error?.code).toBe("PRIVATE_IP_DETECTED");
    expect(pinnedTo).toEqual([]);
  });

  it("resolves once per hop and connects to the checked answer", async () => {
    const rebinding = vi
      .fn<(hostname: string) => Promise<string[]>>()
      .mockResolvedValueOnce([PUBLIC_IP])
      .mockResolvedValue(["127.0.0.1"]);
    const fetchRebinding = createSafeFetch({
      resolve: rebinding,
      connect: toLoopback,
    });

    const result = await fetchRebinding("http://rebind.test/");

    expect(result.error).toBeNull();
    expect(rebinding).toHaveBeenCalledTimes(1);
    expect(pinnedTo).toEqual([PUBLIC_IP]);
  });

  it("resolves once per hop and connects each hop to its checked answer", async () => {
    const PUBLIC_IP_2 = "93.184.216.35";
    const lookups: Record<string, number> = {};
    const rebinding = vi.fn(async (hostname: string) => {
      lookups[hostname] = (lookups[hostname] ?? 0) + 1;
      if (hostname === "hop2.test") {
        return lookups[hostname] === 1 ? [PUBLIC_IP_2] : ["127.0.0.1"];
      }
      return [PUBLIC_IP];
    });
    const fetchRebinding = createSafeFetch({
      resolve: rebinding,
      connect: toLoopback,
    });

    const result = await fetchRebinding("http://hop1.test/multi-1");

    expect(result.error).toBeNull();
    expect(result.hops).toEqual([
      { url: "http://hop1.test/multi-1", status: 302 },
      { url: "http://hop2.test/multi-2", status: 200 },
    ]);
    expect(rebinding.mock.calls.map(([host]) => host)).toEqual([
      "hop1.test",
      "hop2.test",
    ]);
    expect(pinnedTo).toEqual([PUBLIC_IP, PUBLIC_IP_2]);
  });

  it("cuts a 3 MB body at 1 MiB", async () => {
    const result = await safeFetch("http://site.test/big");

    expect(result.bytesRead).toBe(1_048_576);
    expect(result.truncated).toBe(true);
    expect(result.error).toBeNull();
  });

  it("cuts a gzip body that expands past the limit at the same size", async () => {
    const result = await safeFetch("http://site.test/bomb");

    expect(result.bytesRead).toBe(1_048_576);
    expect(result.truncated).toBe(true);
  });

  it("does not call a body of exactly the limit truncated", async () => {
    const result = await safeFetch("http://site.test/exact", { maxBytes: 10 });

    expect(result).toMatchObject({ bytesRead: 10, truncated: false });
  });

  it("reads only HTML unless readBody says otherwise", async () => {
    const skipped = await safeFetch("http://site.test/text");
    const read = await safeFetch("http://site.test/text", {
      readBody: () => true,
    });

    expect(skipped.body).toBeNull();
    expect(read.body?.toString()).toBe("plain");
  });

  it("stops at a URL that repeats", async () => {
    const result = await safeFetch("http://site.test/loop-a");

    expect(result.error?.code).toBe("REDIRECT_LOOP");
    expect(result.hops).toHaveLength(2);
    expect(result.finalStatus).toBeNull();
  });

  it("stops after maxRedirects redirects", async () => {
    const result = await safeFetch("http://site.test/chain/0");

    expect(result.error?.code).toBe("TOO_MANY_REDIRECTS");
    expect(result.hops).toHaveLength(11);
    expect(result.finalStatus).toBe(302);
  });

  it("returns the redirect itself with maxRedirects 0", async () => {
    const result = await safeFetch("http://site.test/moved", {
      maxRedirects: 0,
    });

    expect(result).toMatchObject({ finalStatus: 301, error: null });
    expect(result.headers.get("location")).toBe("/gone");
    expect(requests).toHaveLength(1);
  });

  it("treats a redirect without Location as the final response", async () => {
    const result = await safeFetch("http://site.test/no-location");

    expect(result).toMatchObject({ finalStatus: 302, error: null });
  });

  it("joins repeated headers", async () => {
    const result = await safeFetch("http://site.test/robots-tags");

    expect(result.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it.each(["/silent", "/stall"])("times out on %s", async (path) => {
    const result = await safeFetch(`http://site.test${path}`, {
      timeoutMs: 200,
    });

    expect(result.error?.code).toBe("TIMEOUT");
  });

  it("reports a caller's abort", async () => {
    const result = await safeFetch("http://site.test/silent", {
      signal: AbortSignal.timeout(100),
    });

    expect(result.error?.code).toBe("ABORTED");
  });

  it("reports a name that does not resolve", async () => {
    const missing = createSafeFetch({
      resolve: async () => {
        throw Object.assign(new Error("nope"), { code: "ENOTFOUND" });
      },
      connect: toLoopback,
    });

    const result = await missing("http://missing.test/");

    expect(result.error?.code).toBe("HOSTNAME_NOT_FOUND");
  });

  describe("POST", () => {
    const post = (path: string, options = {}) =>
      safeFetch(`http://site.test${path}`, {
        method: "POST",
        body: '{"host":"site.test"}',
        headers: { "content-type": "application/json; charset=utf-8" },
        readBody: () => true,
        ...options,
      });

    it("sends the method, the body and its length", async () => {
      const result = await post("/submit");

      expect(result.error).toBeNull();
      expect(result.finalStatus).toBe(200);
      expect(result.body?.toString()).toBe("posted");
      expect(sent).toEqual([
        {
          method: "POST",
          url: "/submit",
          body: '{"host":"site.test"}',
          contentLength: String('{"host":"site.test"}'.length),
          contentType: "application/json; charset=utf-8",
        },
      ]);
    });

    it("counts the length in bytes, not characters", async () => {
      await post("/submit", { body: "ä".repeat(10) });

      expect(sent[0]?.contentLength).toBe("20");
      expect(sent[0]?.body).toBe("ä".repeat(10));
    });

    it("does not follow a redirect when maxRedirects is 0", async () => {
      const result = await post("/post-307", { maxRedirects: 0 });

      expect(result.finalStatus).toBe(307);
      expect(sent).toHaveLength(1);
    });

    it("follows a 301 as a GET without the body", async () => {
      const result = await post("/post-301");

      expect(result.finalStatus).toBe(200);
      expect(sent).toHaveLength(1);
      expect(requests.map((request) => request.url)).toEqual(["/after"]);
    });

    it("follows a 307 as the same POST", async () => {
      await post("/post-307");

      expect(sent.map((request) => [request.method, request.url])).toEqual([
        ["POST", "/post-307"],
        ["POST", "/after-post"],
      ]);
      expect(sent[1]?.body).toBe('{"host":"site.test"}');
    });

    it("follows a 307 to another host as a GET without the body", async () => {
      const result = await post("/post-307-away");

      expect(result.finalStatus).toBe(200);
      expect(sent.map((request) => [request.method, request.url])).toEqual([
        ["POST", "/post-307-away"],
      ]);
      expect(requests.map((request) => [request.host, request.url])).toEqual([
        [expect.stringContaining("other.test"), "/after-post"],
      ]);
    });

    it("never sends a body with a GET", async () => {
      await safeFetch("http://site.test/plain", { body: "secret" });

      expect(requests.map((request) => request.url)).toEqual(["/plain"]);
      expect(sent).toHaveLength(0);
    });

    it("still refuses an internal address", async () => {
      const result = await safeFetch("http://internal.test/", {
        method: "POST",
        body: "x",
      });

      expect(result.error?.code).toBe("PRIVATE_IP_DETECTED");
      expect(sent).toHaveLength(0);
    });
  });
});
