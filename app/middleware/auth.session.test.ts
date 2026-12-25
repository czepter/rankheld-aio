import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createSessionHarness,
  type SessionHarness,
} from "~/test/session-harness";
import type { SessionLoader } from "~~/shared/types/session";

// RANKH-152. The page renderer asked Better Auth over HTTP, where every caller
// without a client address shares one counter per path (100 calls in 10
// seconds), and the middleware read the 429 as "not signed in". These tests run
// the real middleware against a real, rate-limited Better Auth.

const clients = vi.hoisted(() => ({
  current: undefined as
    undefined | { getSession: (...args: never[]) => unknown },
}));
vi.mock("~/lib/auth-client", () => ({
  authClient: {
    getSession: (...args: never[]) => clients.current!.getSession(...args),
  },
}));

type Middleware = (to: object) => Promise<unknown>;
type Failure = Error & { statusCode?: number; fatal?: boolean };

let harness: SessionHarness;
let counts: number;
let navigated: string[];

/** What Nuxt gives a middleware while it renders on the server. */
function renderOnServer(options: {
  loader?: SessionLoader;
  cookie?: string;
  prefix?: string;
}) {
  vi.stubGlobal("useRequestEvent", () => ({
    context: { loadSession: options.loader },
  }));
  vi.stubGlobal("useRequestHeaders", () =>
    options.cookie ? { cookie: options.cookie } : {},
  );
  // Where the client of app/lib/auth-client.ts ends up when it is asked, as
  // the middleware did before the loader. Vitest does not define
  // `import.meta.server`, so the old code sends no headers here and the cookie
  // has to come from a jar, the way a browser's does.
  clients.current = harness.clientFor(options.cookie);
  stubApp(options.prefix);
}

/** What it gives one in the browser: no request, the cookie jar does the rest. */
function renderInBrowser(prefix?: string) {
  vi.stubGlobal("useRequestEvent", () => undefined);
  vi.stubGlobal("useRequestHeaders", () => ({}));
  stubApp(prefix);
}

function stubApp(prefix = "") {
  vi.stubGlobal("defineNuxtRouteMiddleware", (handler: unknown) => handler);
  vi.stubGlobal("isVisualPrototypeMode", () => false);
  vi.stubGlobal("useLocalePath", () => (path: string) => `${prefix}${path}`);
  vi.stubGlobal("navigateTo", (to: string) => {
    navigated.push(to);
    return to;
  });
  vi.stubGlobal("createError", (options: Record<string, unknown>) =>
    Object.assign(new Error(String(options.statusMessage)), options),
  );
  vi.stubGlobal("$fetch", async () => {
    counts += 1;
    return { count: 1 };
  });
}

async function middleware(name: "auth" | "admin") {
  vi.resetModules();
  const { default: handler } =
    name === "auth" ? await import("./auth") : await import("./admin");
  return handler as unknown as Middleware;
}

async function visit(handler: Middleware, path = "/dashboard") {
  return handler({ fullPath: path, path, query: {} });
}

/** Where /login was told to send the person back to. */
function loginRedirect(target: unknown) {
  const login = new URL(String(target), "https://aio.example.com");
  return [login.pathname, login.searchParams.get("redirect")];
}

async function failureOf(call: Promise<unknown>) {
  try {
    await call;
  } catch (failure) {
    return failure as Failure;
  }
  return undefined;
}

async function verifiedUser(email: string) {
  const { cookie } = await harness.signUp(email);
  harness.userRow(email).emailVerified = true;
  return cookie;
}

beforeEach(() => {
  harness = createSessionHarness();
  counts = 0;
  navigated = [];
  // What `~/lib/auth-client` is while the renderer has to ask over HTTP.
  clients.current = harness.clientFor();
  stubApp();
});
afterEach(() => vi.unstubAllGlobals());

describe("auth middleware, page rendered on the server", () => {
  it("lets 150 direct page loads with a valid session through", async () => {
    const cookie = await verifiedUser("a@example.com");
    const handler = await middleware("auth");

    for (let load = 1; load <= 150; load++) {
      // Every request of the render has its own loader, as the plugin makes it.
      renderOnServer({ loader: harness.loaderFor(cookie), cookie });
      expect(await visit(handler), `load ${load}`).toBeUndefined();
    }
    expect(navigated).toEqual([]);
    expect(counts).toBe(150);
  });

  it("does not let one account's page loads change another's", async () => {
    const a = await verifiedUser("a@example.com");
    const b = await verifiedUser("b@example.com");
    const handler = await middleware("auth");

    for (let load = 0; load < 150; load++) {
      renderOnServer({ loader: harness.loaderFor(a), cookie: a });
      await visit(handler);
    }
    renderOnServer({ loader: harness.loaderFor(b), cookie: b });
    expect(await visit(handler)).toBeUndefined();
    expect(navigated).toEqual([]);
  });

  it("asks once per request, however many middlewares want the session", async () => {
    const cookie = await verifiedUser("a@example.com");
    const lookups = vi.fn(() =>
      harness.auth.api.getSession({ headers: new Headers({ cookie }) }),
    );
    const { createSessionLoader } =
      await import("../../server/utils/ssr-session");
    const loader = createSessionLoader(
      { headers: new Headers({ cookie }) },
      lookups,
    );
    renderOnServer({ loader, cookie });

    await visit(await middleware("auth"));
    await visit(await middleware("admin")).catch(() => undefined);

    expect(lookups).toHaveBeenCalledTimes(1);
  });

  it("falls back to asking over HTTP, with the cookie, when the request has no loader", async () => {
    const cookie = await verifiedUser("a@example.com");
    renderOnServer({ loader: undefined, cookie });
    clients.current = harness.clientFor(); // no jar: only the header can carry it

    expect(await visit(await middleware("auth"))).toBeUndefined();
  });

  describe("a session check that fails is not 'signed out'", () => {
    it("answers with the error page and renders nothing when the lookup fails", async () => {
      renderOnServer({
        loader: async () => {
          throw new Error("database is down");
        },
      });

      const failure = await failureOf(visit(await middleware("auth")));

      expect(failure).toMatchObject({ statusCode: 503, fatal: true });
      expect(navigated).toEqual([]);
      expect(counts).toBe(0);
    });

    it("does the same in the admin middleware", async () => {
      renderOnServer({
        loader: async () => {
          throw new Error("database is down");
        },
      });

      const failure = await failureOf(visit(await middleware("admin")));

      expect(failure).toMatchObject({ statusCode: 503, fatal: true });
      expect(navigated).toEqual([]);
    });

    it("does the same when the HTTP answer is 429", async () => {
      const cookie = await verifiedUser("a@example.com");
      const handler = await middleware("auth");

      // The shared counter is full: this is what the middleware used to turn
      // into a redirect for everybody.
      for (let call = 0; call < 100; call++) {
        renderOnServer({ loader: undefined, cookie });
        expect(await visit(handler)).toBeUndefined();
      }
      renderOnServer({ loader: undefined, cookie });
      const failure = await failureOf(visit(handler));

      expect(failure).toMatchObject({ statusCode: 503, fatal: true });
      expect(navigated).toEqual([]);
    });
  });

  describe("as before", () => {
    it.each([
      ["", "/project/proj_1/settings/project?section=weekly-report"],
      ["/en", "/en/project/proj_1/serp-tracking?startDate=2026-12-14"],
    ])(
      "sends nobody to /login with the way back (prefix %j)",
      async (prefix, path) => {
        renderOnServer({ loader: harness.loaderFor(""), prefix });

        await visit(await middleware("auth"), path);

        const login = new URL(navigated[0]!, "https://aio.example.com");
        expect(login.pathname).toBe(`${prefix}/login`);
        expect(login.searchParams.get("redirect")).toBe(path);
      },
    );

    it("sends a session that has run out to /login", async () => {
      const cookie = await verifiedUser("a@example.com");
      for (const row of harness.db.session) {
        row.expiresAt = new Date(Date.now() - 60_000);
      }
      renderOnServer({ loader: harness.loaderFor(cookie), cookie });

      await visit(await middleware("auth"), "/project/p1?tab=x");

      expect(loginRedirect(navigated[0])).toEqual([
        "/login",
        "/project/p1?tab=x",
      ]);
    });

    it.each([
      [
        "a token nobody issued",
        () => "better-auth.session_token=made-up.value",
      ],
      ["a cookie with no value", () => "better-auth.session_token="],
      ["something that is no cookie", () => "garbage"],
      [
        "a real cookie with its signature cut",
        (cookie: string) => cookie.replace(/.{6}(;|$)/, "xxxxxx$1"),
      ],
    ])("sends %s to /login", async (_name, spoil) => {
      const cookie = spoil(await verifiedUser("a@example.com"));
      renderOnServer({ loader: harness.loaderFor(cookie), cookie });

      const target = await visit(await middleware("auth"), "/project/p1?tab=x");

      expect(loginRedirect(target)).toEqual(["/login", "/project/p1?tab=x"]);
      expect(counts).toBe(0);
    });

    it("holds an unconfirmed address at /verify-email-pending", async () => {
      const { cookie } = await harness.signUp("new@example.com");
      renderOnServer({
        loader: harness.loaderFor(cookie),
        cookie,
        prefix: "/en",
      });

      await visit(await middleware("auth"));

      expect(navigated).toEqual(["/en/verify-email-pending"]);
    });

    it("sends somebody without a project to the onboarding", async () => {
      const cookie = await verifiedUser("a@example.com");
      vi.stubGlobal("$fetch", async () => ({ count: 0 }));
      renderOnServer({ loader: harness.loaderFor(cookie), cookie });
      vi.stubGlobal("$fetch", async () => ({ count: 0 }));

      await visit(await middleware("auth"));

      expect(navigated).toEqual(["/onboarding"]);
    });
  });
});

describe("auth middleware, in the browser", () => {
  it("lets a session through", async () => {
    const cookie = await verifiedUser("a@example.com");
    clients.current = harness.clientFor(cookie);
    renderInBrowser();

    expect(await visit(await middleware("auth"))).toBeUndefined();
  });

  it("sends a signed-out visitor to /login", async () => {
    clients.current = harness.clientFor();
    renderInBrowser("/en");

    await visit(await middleware("auth"), "/en/dashboard");

    expect(navigated[0]).toMatch(/^\/en\/login\?redirect=/);
  });

  it("sends an invalid cookie to /login", async () => {
    clients.current = harness.clientFor(
      "better-auth.session_token=made-up.value",
    );
    renderInBrowser();

    await visit(await middleware("auth"));

    expect(navigated[0]).toMatch(/^\/login\?redirect=/);
  });

  it("answers with the error page, not /login, when the limiter says 429", async () => {
    const cookie = await verifiedUser("a@example.com");
    clients.current = harness.clientFor(cookie);
    renderInBrowser();
    const handler = await middleware("auth");

    for (let call = 0; call < 100; call++) await visit(handler);
    const failure = await failureOf(visit(handler));

    expect(failure).toMatchObject({ statusCode: 503, fatal: true });
    expect(navigated).toEqual([]);
  });
});

describe("admin middleware", () => {
  it("lets an admin through, 150 times in a row", async () => {
    const cookie = await verifiedUser("root@example.com");
    harness.userRow("root@example.com").role = "admin";
    const handler = await middleware("admin");

    for (let load = 0; load < 150; load++) {
      renderOnServer({ loader: harness.loaderFor(cookie), cookie });
      expect(await visit(handler, "/admin")).toBeUndefined();
    }
    expect(navigated).toEqual([]);
  });

  it("answers 403 for somebody who is not one", async () => {
    const cookie = await verifiedUser("a@example.com");
    renderOnServer({ loader: harness.loaderFor(cookie), cookie });

    const failure = await failureOf(visit(await middleware("admin"), "/admin"));

    expect(failure).toMatchObject({ statusCode: 403, fatal: true });
  });

  it("sends a signed-out visitor to /login", async () => {
    renderOnServer({ loader: harness.loaderFor(""), prefix: "/en" });

    await visit(await middleware("admin"), "/en/admin");

    const login = new URL(navigated[0]!, "https://aio.example.com");
    expect(login.pathname).toBe("/en/login");
    expect(login.searchParams.get("redirect")).toBe("/en/admin");
  });
});
