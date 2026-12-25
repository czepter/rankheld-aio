import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { createAuthClient } from "better-auth/vue";

import { createSessionLoader } from "../../server/utils/ssr-session";

/**
 * A real Better Auth with its rate limiter switched on, as it is in
 * production, and a client that talks to it without a network. What the page
 * renderer does against it is what the app does against the real one:
 *
 * - `clientFor` asks over HTTP, through `auth.handler`, where the limiter sits.
 *   That is how the middleware asked before RANKH-152.
 * - `loaderFor` asks in process, as server/plugins/03-ssr-session.ts does.
 *
 * The counters live in this instance's own store: Better Auth's in-process
 * store is shared by everything in the test worker and could not be reset
 * between tests. The rule is the same one (100 calls in 10 seconds, all
 * callers without a client address under one key per path).
 */
const ORIGIN = "http://localhost:3000";

export function createSessionHarness() {
  const db = {
    user: [] as Record<string, unknown>[],
    session: [] as Record<string, unknown>[],
    account: [] as Record<string, unknown>[],
    verification: [] as Record<string, unknown>[],
    rateLimit: [] as Record<string, unknown>[],
  };

  const auth = betterAuth({
    baseURL: ORIGIN,
    secret: "test-secret-test-secret-test-secret-1234",
    database: memoryAdapter(db),
    emailAndPassword: { enabled: true },
    rateLimit: { enabled: true, storage: "database" },
    user: {
      additionalFields: {
        role: { type: "string", defaultValue: "user", input: false },
      },
    },
  });

  /**
   * The client the app builds in app/lib/auth-client.ts, wired to `auth`
   * without a network. In a browser the cookie jar adds the session cookie to
   * every call; pass it as `jar` to get that. A call that sets its own headers
   * (the page renderer passing the cookie on) keeps them.
   */
  function clientFor(jar?: string) {
    return createAuthClient({
      baseURL: ORIGIN,
      fetchOptions: {
        customFetchImpl: (input: RequestInfo | URL, init?: RequestInit) => {
          const request = new Request(input, init);
          if (jar && !request.headers.has("cookie")) {
            request.headers.set("cookie", jar);
          }
          return auth.handler(request);
        },
      },
    });
  }

  /** Signs somebody up and returns the cookie header their browser would send. */
  async function signUp(email: string) {
    const { headers } = await auth.api.signUpEmail({
      body: { email, password: "correct-horse-battery", name: email },
      returnHeaders: true,
    });
    const cookie = headers
      .getSetCookie()
      .map((line) => line.split(";")[0])
      .join("; ");
    return { cookie };
  }

  function userRow(email: string) {
    const row = db.user.find((user) => user.email === email);
    if (!row) throw new Error(`no user ${email}`);
    return row;
  }

  /** The loader the Nitro plugin puts on the request context. */
  function loaderFor(cookie: string) {
    return createSessionLoader(
      { headers: new Headers({ cookie }) },
      (headers) => auth.api.getSession({ headers }),
    );
  }

  return { auth, clientFor, db, signUp, userRow, loaderFor };
}

export type SessionHarness = ReturnType<typeof createSessionHarness>;
