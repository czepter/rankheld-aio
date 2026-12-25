import { beforeEach, describe, expect, it, vi } from "vitest";

import { createSessionHarness } from "~~/app/test/session-harness";

// RANKH-152. The page renderer reads the session inside the process; the
// brakes on the way in stay where they are.

const getSession = vi.fn();
vi.mock("#server/utils/auth", () => ({ auth: { api: { getSession } } }));

const hooks = new Map<string, (event: never) => void>();

async function loadPlugin() {
  vi.resetModules();
  vi.stubGlobal("defineNitroPlugin", (fn: (app: unknown) => void) =>
    fn({ hooks: { hook: (name: string, cb: never) => hooks.set(name, cb) } }),
  );
  await import("../03-ssr-session");
}

function request(cookie = "better-auth.session_token=abc") {
  const event = { headers: new Headers({ cookie }), context: {} } as {
    headers: Headers;
    context: { loadSession?: () => Promise<unknown> };
  };
  hooks.get("request")!(event as never);
  return event;
}

beforeEach(async () => {
  getSession.mockReset();
  hooks.clear();
  await loadPlugin();
});

describe("03-ssr-session plugin", () => {
  it("puts a loader on every request and looks nothing up until it is asked", () => {
    const event = request();

    expect(event.context.loadSession).toBeTypeOf("function");
    expect(getSession).not.toHaveBeenCalled();
  });

  it("reads the session of that request with Better Auth, in process", async () => {
    const session = { session: { id: "s1" }, user: { id: "u1" } };
    getSession.mockResolvedValue(session);
    const event = request("better-auth.session_token=mine");

    expect(await event.context.loadSession!()).toBe(session);
    expect(await event.context.loadSession!()).toBe(session);

    expect(getSession).toHaveBeenCalledTimes(1);
    const { headers } = getSession.mock.calls[0]![0] as { headers: Headers };
    expect(headers.get("cookie")).toBe("better-auth.session_token=mine");
  });

  it("gives every request its own loader", async () => {
    getSession.mockResolvedValueOnce({ user: { id: "a" } });
    getSession.mockResolvedValueOnce({ user: { id: "b" } });
    const first = request("better-auth.session_token=a");
    const second = request("better-auth.session_token=b");

    expect(await first.context.loadSession!()).toEqual({ user: { id: "a" } });
    expect(await second.context.loadSession!()).toEqual({ user: { id: "b" } });
  });

  it("passes a failed lookup on instead of reading it as signed out", async () => {
    getSession.mockRejectedValue(new Error("database is down"));

    await expect(request().context.loadSession!()).rejects.toThrow(
      "database is down",
    );
  });

  it("reports nobody signed in as null", async () => {
    getSession.mockResolvedValue(null);

    expect(await request().context.loadSession!()).toBeNull();
  });
});

describe("a session that is due for renewal", () => {
  const DAY = 24 * 60 * 60 * 1000;

  // Better Auth pushes the expiry of a session out when it is checked after
  // `updateAge` (a day) has passed. The check must keep doing that, whichever
  // way it is asked: it is what keeps somebody who uses the app signed in.
  async function dueSession() {
    const harness = createSessionHarness();
    const { cookie } = await harness.signUp("a@example.com");
    const row = harness.db.session[0]!;
    const dueAt = new Date(Date.now() + 5 * DAY);
    row.expiresAt = dueAt;
    return { harness, cookie, row, dueAt };
  }

  it("is renewed by the in-process check", async () => {
    const { harness, cookie, row, dueAt } = await dueSession();

    await harness.loaderFor(cookie)();

    expect((row.expiresAt as Date).getTime()).toBeGreaterThan(
      dueAt.getTime() + DAY,
    );
  });

  it("was renewed the same way by the HTTP check", async () => {
    const { harness, cookie, row, dueAt } = await dueSession();

    await harness.clientFor(cookie).getSession();

    expect((row.expiresAt as Date).getTime()).toBeGreaterThan(
      dueAt.getTime() + DAY,
    );
  });
});

describe("the limits on passwords stay", () => {
  async function attempt(
    harness: ReturnType<typeof createSessionHarness>,
    path: string,
    body: object,
    address?: string,
  ) {
    const response = await harness.auth.handler(
      new Request(`http://localhost:3000/api/auth${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:3000",
          ...(address && { "x-forwarded-for": address }),
        },
        body: JSON.stringify(body),
      }),
    );
    return response.status;
  }

  it("still refuses a fourth sign-in attempt within ten seconds, with in-process session reads in between", async () => {
    const harness = createSessionHarness();
    const { cookie } = await harness.signUp("a@example.com");
    const statuses: number[] = [];

    for (let guess = 0; guess < 4; guess++) {
      for (let read = 0; read < 40; read++) {
        await harness.loaderFor(cookie)();
      }
      statuses.push(
        await attempt(harness, "/sign-in/email", {
          email: "a@example.com",
          password: `wrong-${guess}`,
        }),
      );
    }

    expect(statuses).toEqual([401, 401, 401, 429]);
  });

  it("refuses a client after too many failed sign-ins and leaves another client alone", async () => {
    const harness = createSessionHarness();
    await harness.signUp("a@example.com");
    const guess = (address: string, n: number) =>
      attempt(
        harness,
        "/sign-in/email",
        { email: "a@example.com", password: `wrong-${n}` },
        address,
      );

    const guesser = [];
    for (let n = 0; n < 6; n++) guesser.push(await guess("203.0.113.7", n));
    const bystander = await guess("203.0.113.8", 0);

    expect(guesser).toEqual([401, 401, 401, 429, 429, 429]);
    expect(bystander).toBe(401);
  });

  it("still refuses a fourth sign-up and a fourth password reset", async () => {
    const harness = createSessionHarness();

    const signUps = [];
    for (let n = 0; n < 4; n++) {
      signUps.push(
        await attempt(harness, "/sign-up/email", {
          email: `x${n}@example.com`,
          password: "short",
          name: "x",
        }),
      );
    }
    const resets = [];
    for (let n = 0; n < 4; n++) {
      resets.push(
        await attempt(harness, "/request-password-reset", {
          email: "nobody@example.com",
          redirectTo: "http://localhost:3000/reset",
        }),
      );
    }

    expect(signUps.slice(0, 3)).not.toContain(429);
    expect(signUps[3]).toBe(429);
    expect(resets.slice(0, 3)).not.toContain(429);
    expect(resets[3]).toBe(429);
  });
});
