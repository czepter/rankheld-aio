import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { dirname, join, relative } from "node:path";

import type { Browser } from "puppeteer-core";
import { describe, expect, it, vi } from "vitest";

import type { SafeFetchResult } from "#server/infra/outbound/safe-fetch";

import {
  createResourceFetch,
  runGuardedLighthouse,
} from "../lighthouse-session";

const job = {
  endpoint: "ws://browserless:3000/",
  headers: {},
  url: "https://example.com/",
  config: { extends: "lighthouse:default" },
};

const resolve = async (host: string) => [
  host === "internal.test" ? "10.0.0.5" : "93.184.216.34",
];

type Paused = {
  requestId: string;
  request: { url: string };
  resourceType: string;
  frameId: string;
};

/** Just enough of a browser: it records what it was told, in order. */
function fakeBrowser() {
  const log: string[] = [];
  let paused: (event: Paused) => void = () => {};
  const session = {
    on: (_event: string, listener: typeof paused) => {
      paused = listener;
    },
    send: async (method: string, params?: { requestId?: string }) => {
      log.push(params?.requestId ? `${method} ${params.requestId}` : method);
    },
  };
  const pageSession = {
    send: async () => ({ frameTree: { frame: { id: "main" } } }),
  };
  const browser = {
    once: () => {},
    target: () => ({ createCDPSession: async () => session }),
    newPage: async () => {
      log.push("newPage");
      return { createCDPSession: async () => pageSession };
    },
    close: async () => void log.push("close"),
    disconnect: async () => void log.push("disconnect"),
  };
  return {
    log,
    connect: async () => browser as unknown as Browser,
    request: (
      requestId: string,
      url: string,
      resourceType = "Image",
      frameId = "main",
    ) => paused({ requestId, request: { url }, resourceType, frameId }),
  };
}

const never = () => new Promise<never>(() => {});

const gathered = { artifacts: {}, runnerOptions: {} };
const audit = (lhr: unknown) => (async () => ({ lhr })) as never;

describe("runGuardedLighthouse", () => {
  it("checks requests before any page exists, and closes the browser before scoring", async () => {
    const fake = fakeBrowser();
    const result = await runGuardedLighthouse(
      job,
      new AbortController().signal,
      {
        connect: fake.connect,
        resolve,
        gather: (async () => {
          fake.request("1", "https://example.com/a.png");
          fake.request("2", "https://internal.test/a.png");
          fake.request("3", "http://redis:6379/");
          await vi.waitFor(() => expect(fake.log).toHaveLength(5));
          return gathered;
        }) as never,
        audit: (async () => {
          fake.log.push("audit");
          return { lhr: { audits: {} } };
        }) as never,
      },
    );

    expect(result).toEqual({ audits: {} });
    expect(fake.log.slice(0, 2)).toEqual(["Fetch.enable", "newPage"]);
    expect(fake.log).toContain("Fetch.continueRequest 1");
    expect(fake.log).toContain("Fetch.failRequest 2");
    expect(fake.log).toContain("Fetch.failRequest 3");
    expect(fake.log.slice(-3)).toEqual(["close", "disconnect", "audit"]);
  });

  it("fails the run when the page itself leads somewhere refused", async () => {
    const fake = fakeBrowser();
    await expect(
      runGuardedLighthouse(job, new AbortController().signal, {
        connect: fake.connect,
        resolve,
        gather: (async () => {
          fake.request("1", "http://internal.test/", "Document");
          return never();
        }) as never,
      }),
    ).rejects.toThrow("led to a URL the server may not request");
    expect(fake.log.slice(-2)).toEqual(["close", "disconnect"]);
  });

  it("only refuses a frame's document, and goes on", async () => {
    const fake = fakeBrowser();
    await expect(
      runGuardedLighthouse(job, new AbortController().signal, {
        connect: fake.connect,
        resolve,
        gather: (async () => {
          fake.request("1", "http://internal.test/", "Document", "child");
          await vi.waitFor(() =>
            expect(fake.log).toContain("Fetch.failRequest 1"),
          );
          return gathered;
        }) as never,
        audit: audit("done"),
      }),
    ).resolves.toBe("done");
  });

  it("closes the browser when the run is aborted", async () => {
    const fake = fakeBrowser();
    const abort = new AbortController();
    await expect(
      runGuardedLighthouse(job, abort.signal, {
        connect: fake.connect,
        resolve,
        gather: (async () => {
          abort.abort(new Error("out of time"));
          return never();
        }) as never,
      }),
    ).rejects.toThrow("out of time");
    expect(fake.log.slice(-2)).toEqual(["close", "disconnect"]);
  });
});

describe("a browser that refuses the connection", () => {
  // Through the real puppeteer: it rejects with a WebSocket event, not an
  // `Error`, and the event reached the activity list as "[object Object]".
  it("says why", async () => {
    const server = createServer();
    server.on("upgrade", (_request, socket) =>
      socket.end(
        "HTTP/1.1 429 Too Many Requests\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
      ),
    );
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;

    try {
      await expect(
        runGuardedLighthouse(
          { ...job, endpoint: `ws://127.0.0.1:${port}/` },
          new AbortController().signal,
        ),
      ).rejects.toThrow(
        "Browserless connection failed: Unexpected server response: 429",
      );
    } finally {
      server.close();
    }
  });
});

describe("what Lighthouse reads on its own", () => {
  const answer = (over: Partial<SafeFetchResult>) =>
    vi.fn(async () => ({
      finalStatus: 200,
      headers: new Headers({ "Content-Type": "text/plain" }),
      body: Buffer.from("User-agent: *"),
      truncated: false,
      error: null,
      ...over,
    })) as never;

  it("hands over status, text and headers", async () => {
    await expect(
      createResourceFetch(answer({}))("https://example.com/robots.txt"),
    ).resolves.toEqual({
      status: 200,
      content: "User-agent: *",
      headers: { "content-type": "text/plain" },
    });
  });

  it.each([
    { error: { code: "PRIVATE_IP_DETECTED", message: "no" } },
    { truncated: true },
  ])("gives nothing for %o", async (over) => {
    await expect(
      createResourceFetch(answer(over))("https://example.com/robots.txt"),
    ).resolves.toEqual({ status: null, content: null, headers: null });
  });

  // The replacement covers one method. An upgrade that loads anything over the
  // protocol from somewhere else would go unchecked.
  it("is still all that Lighthouse loads over the DevTools protocol", () => {
    const core = join(
      dirname(createRequire(import.meta.url).resolve("lighthouse")),
    );
    const users = readdirSync(core, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".js"))
      .filter((file) =>
        readFileSync(join(core, file), "utf8").includes(
          "'Network.loadNetworkResource'",
        ),
      )
      .map((file) => relative(core, join(core, file)));

    expect(users).toEqual([join("gather", "fetcher.js")]);
  });
});
