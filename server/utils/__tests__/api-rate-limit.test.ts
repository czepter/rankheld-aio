import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { createApp, eventHandler, toNodeListener } from "h3";
import { beforeEach, describe, expect, it } from "vitest";

import { apiRateLimiter } from "../../../scripts/api-rate-limit.mjs";
import { storage } from "../../test/nitropack-runtime-stub";

// RANKH-152. nuxt-security limits /api/** per client address. The page
// renderer's own `$fetch("/api/...")` has none. This runs the real limiter and
// Nitro's own way of making such a call.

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
  const app = createApp();
  app.use(limiter.default);
  app.use(
    "/api/projects/count",
    eventHandler(() => ({ count: 1 })),
  );
  return toNodeListener(app);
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
