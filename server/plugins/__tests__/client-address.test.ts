import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

import {
  createApp,
  eventHandler,
  getRequestHeaders,
  toNodeListener,
  toWebRequest,
} from "h3";
import { describe, expect, it, vi } from "vitest";

import { createSessionHarness } from "~~/app/test/session-harness";
import { clientAddressOf } from "#server/utils/client-address";

// server/plugins/00-client-address.ts resolves the client address once and
// leaves it as the only X-Forwarded-For entry, for every later reader.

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
await import("../00-client-address");

const require = createRequire(import.meta.url);
// The way Nitro answers the server's calls to itself (nitropack/runtime/internal/app).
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

type Listener = (req: unknown, res: unknown) => unknown;
const PROXY = "10.0.1.5";

function app(routes: Record<string, Parameters<typeof eventHandler>[0]>) {
  const h3 = createApp({ onRequest: (event) => onRequest(event as never) });
  for (const [path, handler] of Object.entries(routes)) {
    h3.use(path, eventHandler(handler));
  }
  return toNodeListener(h3) as Listener;
}

/** A request through our proxy, which appended the client's real address. */
const viaProxy = (listener: Listener, path: string, init: RequestInit = {}) =>
  mockHttp.fetchNodeRequestHandler(
    (req: { socket: { remoteAddress: string } }, res: unknown) => {
      req.socket.remoteAddress = PROXY;
      return listener(req, res);
    },
    path,
    init,
  );

describe("00-client-address plugin", () => {
  it("hands the visitor's address on through the page renderer's call to the share API", async () => {
    // The share API, answered in process: no connection.
    const api = app({
      "/api/share/t": (event) => clientAddressOf(event) ?? "",
    });
    // What app/pages/s/[token].vue does while rendering on the server.
    const page = app({
      "/s/t": async (event) => {
        const headers = getRequestHeaders(event);
        const forwarded = { "x-forwarded-for": headers["x-forwarded-for"]! };
        const answer = await mockHttp.fetchNodeRequestHandler(
          api,
          "/api/share/t",
          { headers: forwarded },
        );
        return answer.text();
      },
    });

    const appended = await viaProxy(page, "/s/t", {
      headers: { "x-forwarded-for": "198.51.100.1, 203.0.113.7" },
    });
    const noHeader = await viaProxy(page, "/s/t");

    expect(await appended.text()).toBe("203.0.113.7");
    expect(await noHeader.text()).toBe(PROXY);
  });

  it("gives Better Auth the resolved address, stored on the session", async () => {
    const harness = createSessionHarness();
    await harness.signUp("a@example.com");
    const server = app({
      "/api/auth": (event) => harness.auth.handler(toWebRequest(event)),
    });

    const answer = await viaProxy(server, "/api/auth/sign-in/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:3000",
        "x-forwarded-for": "198.51.100.1, 203.0.113.7",
      },
      body: JSON.stringify({
        email: "a@example.com",
        password: "correct-horse-battery",
      }),
    });

    expect(answer.status).toBe(200);
    expect(harness.db.session.at(-1)!.ipAddress).toBe("203.0.113.7");
  });

  it("drops a header the client sent on a call without any address", async () => {
    const seen = app({
      "/x": (event) => getRequestHeaders(event)["x-forwarded-for"] ?? "none",
    });

    const answer = await mockHttp.fetchNodeRequestHandler(seen, "/x", {
      headers: { "x-forwarded-for": "not-an-address" },
    });

    expect(await answer.text()).toBe("none");
  });
});
