import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { createApp, eventHandler, toNodeListener } from "h3";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiRateLimiter } from "../../../scripts/api-rate-limit.mjs";
import { storage } from "../../test/nitropack-runtime-stub";

// nuxt-security limits /api/** per client address. The page renderer's own
// `$fetch("/api/...")` has none (RANKH-152). This runs the real limiter behind
// the real plugin that resolves the client address, with Nitro's own way of
// making such a call.

const store = storage;

const require = createRequire(import.meta.url);
const nuxtSecurity = dirname(require.resolve("nuxt-security"));
// Nitro makes the renderer's calls with node-mock-http (nitropack/runtime/internal/app).
const fromNitro = createRequire(
  createRequire(require.resolve("nuxt/package.json")).resolve(
    "nitropack/package.json",
  ),
);
const mockHttp = (await import(
  pathToFileURL(fromNitro.resolve("node-mock-http")).href
)) as {
  fetchNodeRequestHandler: (
    handler: unknown,
    url: string,
    init?: RequestInit,
  ) => Promise<Response>;
};
const context = (await import(
  pathToFileURL(join(nuxtSecurity, "runtime/nitro/context/index.js")).href
)) as { getAppSecurityOptions: () => Record<string, unknown> };
const limiter = (await import(
  pathToFileURL(join(nuxtSecurity, "runtime/server/middleware/rateLimiter.js"))
    .href
)) as { default: Parameters<ReturnType<typeof createApp>["use"]>[0] };

/** server/plugins/00-client-address.ts, as Nitro registers it. */
let onRequest: (event: never) => void;
vi.stubGlobal("defineNitroPlugin", (fn: (app: unknown) => void) =>
  fn({
    hooks: {
      hook: (name: string, cb: (event: never) => void) => {
        if (name === "request") onRequest = cb;
      },
    },
  }),
);
await import("../../plugins/00-client-address");

/** The rules nuxt-security builds from nuxt.config.ts: its page default, and ours for /api/**. */
function useRules(apiLimiter: Record<string, unknown>) {
  const rules = context.getAppSecurityOptions();
  for (const key of Object.keys(rules)) Reflect.deleteProperty(rules, key);
  rules["/**"] = {
    enabled: true,
    rateLimiter: { tokensPerInterval: 150, interval: 300_000 },
  };
  rules["/api/**"] = { enabled: true, rateLimiter: apiLimiter };
}

function server() {
  const app = createApp({ onRequest: (event) => onRequest(event as never) });
  app.use(limiter.default);
  app.use(
    "/api/projects/count",
    eventHandler(() => ({ count: 1 })),
  );
  app.use(
    "/login",
    eventHandler(() => "page"),
  );
  return toNodeListener(app);
}

/** Our proxy's own address: every request from outside arrives from it. */
const PROXY = "10.0.1.5";

type Listener = (req: unknown, res: unknown) => unknown;

/**
 * A request from outside through our proxy: the connection comes from the
 * proxy, and X-Forwarded-For is what the proxy passes on. A proxy that
 * replaces the header passes one entry; one that appends passes the client's
 * entries and then the client's real address.
 */
const viaProxy = (
  listener: Listener,
  forwardedFor: string | undefined,
  path = "/api/projects/count",
) =>
  mockHttp.fetchNodeRequestHandler(
    (req: { socket: { remoteAddress: string } }, res: unknown) => {
      req.socket.remoteAddress = PROXY;
      return listener(req, res);
    },
    path,
    {
      headers:
        forwardedFor === undefined ? {} : { "x-forwarded-for": forwardedFor },
    },
  );

async function statuses(count: number, call: (n: number) => Promise<Response>) {
  const seen: number[] = [];
  for (let n = 0; n < count; n++) seen.push((await call(n)).status);
  return seen;
}

/** The renderer's call: no socket address, only the cookie passed on. */
const inside = (handler: unknown, cookie: string) =>
  mockHttp.fetchNodeRequestHandler(handler, "/api/projects/count", {
    headers: { cookie },
  });

/** A browser's call arriving through the proxy, which sets X-Forwarded-For. */
const outside = (handler: unknown, address: string) =>
  mockHttp.fetchNodeRequestHandler(handler, "/api/projects/count", {
    headers: { "x-forwarded-for": address },
  });

beforeEach(() => store.clear());

describe("/api/** limiter, on the configuration the app uses", () => {
  beforeEach(() => useRules(apiRateLimiter));

  it("lets the renderer's calls for two people through, far past 1000", async () => {
    const handler = server();
    const statuses = new Set<number>();

    for (let call = 0; call < 1500; call++) {
      const answer = await inside(handler, `session=person-${call % 2}`);
      statuses.add(answer.status);
    }

    expect(statuses).toEqual(new Set([200]));
  });

  it("still limits a client by its address, one address not affecting another", async () => {
    const handler = server();

    let last = 200;
    for (let call = 0; call < 1002; call++) {
      last = (await outside(handler, "203.0.113.7")).status;
    }
    const other = await outside(handler, "203.0.113.8");

    expect(last).toBe(429);
    expect(other.status).toBe(200);
  });

  it.each(["", "  ", ", 203.0.113.9"])(
    "does not let a client pass for the renderer by sending X-Forwarded-For: %j",
    async (forged) => {
      const listener = server();
      // A connection from outside has a socket with the peer's address.
      const handler = (
        req: { socket: { remoteAddress: string } },
        res: unknown,
      ) => {
        req.socket.remoteAddress = "203.0.113.9";
        return (listener as (req: unknown, res: unknown) => unknown)(req, res);
      };
      const call = () =>
        mockHttp.fetchNodeRequestHandler(handler, "/api/projects/count", {
          headers: { "x-forwarded-for": forged },
        });

      let last = 200;
      for (let n = 0; n < 1002; n++) last = (await call()).status;

      expect(last).toBe(429);
    },
  );
});

describe("/api/** limiter, by the address our proxy wrote", () => {
  beforeEach(() => useRules(apiRateLimiter));

  it.each([
    ["replaces the header", (_: number) => "203.0.113.7"],
    [
      "appends to the header",
      (n: number) => `198.51.100.${n % 250}, 10.9.${n % 7}.1, 203.0.113.7`,
    ],
  ])(
    "stops a client whose own entries change on every call, when the proxy %s",
    async (_, header) => {
      const listener = server() as Listener;

      const seen = await statuses(1002, (n) => viaProxy(listener, header(n)));

      expect(seen.slice(0, 1001).every((status) => status === 200)).toBe(true);
      expect(seen[1001]).toBe(429);
    },
  );

  it("does not spend another address's budget on an entry the client wrote", async () => {
    const listener = server() as Listener;

    await statuses(1002, () => viaProxy(listener, "203.0.113.8, 203.0.113.7"));
    const victim = await viaProxy(listener, "203.0.113.8");
    const victimBehindAppendingProxy = await viaProxy(
      listener,
      "192.0.2.1, 203.0.113.8",
    );

    expect(victim.status).toBe(200);
    expect(victimBehindAppendingProxy.status).toBe(200);
  });

  it("lets two visitors with different addresses through while each other is stopped", async () => {
    const listener = server() as Listener;

    const first = await statuses(1002, () =>
      viaProxy(listener, "198.51.100.1, 203.0.113.7"),
    );
    const second = await viaProxy(listener, "198.51.100.1, 203.0.113.8");

    expect(first[1001]).toBe(429);
    expect(second.status).toBe(200);
  });

  it("counts the connection's address when there is no header, and still limits", async () => {
    const listener = server() as Listener;

    const seen = await statuses(1002, () => viaProxy(listener, undefined));

    expect(seen[1000]).toBe(200);
    expect(seen[1001]).toBe(429);
    expect(
      (
        await mockHttp.fetchNodeRequestHandler(
          (req: { socket: { remoteAddress: string } }, res: unknown) => {
            req.socket.remoteAddress = "10.0.1.6";
            return listener(req, res);
          },
          "/api/projects/count",
        )
      ).status,
    ).toBe(200);
  });

  it("does the same for the default limit on pages", async () => {
    const listener = server() as Listener;

    const seen = await statuses(152, (n) =>
      viaProxy(listener, `198.51.100.${n % 250}, 203.0.113.7`, "/login"),
    );

    expect(seen[150]).toBe(200);
    expect(seen[151]).toBe(429);
  });
});

describe("/api/** limiter as it was", () => {
  const { whiteList: _whiteList, ...before } = apiRateLimiter;
  beforeEach(() => useRules(before));

  it("put every person's renderer calls into one shared budget", async () => {
    const handler = server();

    const statuses: number[] = [];
    for (let call = 0; call < 1002; call++) {
      statuses.push(
        (await inside(handler, `session=person-${call % 2}`)).status,
      );
    }

    expect([...store.keys()]).toEqual(["/api/**"]);
    expect(statuses.slice(0, 1001).every((status) => status === 200)).toBe(
      true,
    );
    expect(statuses[1001]).toBe(429);
  });
});

describe("nuxt.config.ts", () => {
  it("gives /api/** the limit tested here", () => {
    const config = readFileSync("nuxt.config.ts", "utf8");

    expect(config).toContain(
      '"/api/**": {\n      security: {\n        rateLimiter: apiRateLimiter,',
    );
  });
});
