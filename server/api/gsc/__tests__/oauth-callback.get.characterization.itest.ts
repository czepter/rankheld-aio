// Freezes server/api/gsc/oauth-callback.get.ts's current behavior exactly.
// Sub-project 5 moves this endpoint onto the service layer; this test is
// the gate that move must reproduce byte-for-byte.
//
// The Google client is stubbed at its boundary (getOAuthClient) — no
// network calls, ever. encryptToken/decryptToken/verifyOAuthState/
// createOAuthState run for real (the token *lifecycle* — when/how tokens
// are encrypted — must not change), but no test here ever asserts on or
// logs a token value; only shape and non-secret fields (connection id,
// project cuid, redirect path) are checked.

import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { EventHandler, H3Event } from "h3";

import { db } from "#server/db";
import { gscConnections } from "#server/db/schema.postgres";
import { installNitroGlobals, mockSession } from "#server/test/endpoint";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { createOAuthState as createUnboundState } from "#server/utils/gsc-oauth";
import { eq } from "drizzle-orm";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

vi.mock("#server/utils/gsc-oauth", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("#server/utils/gsc-oauth")>();
  return { ...actual, getOAuthClient: vi.fn() };
});

/**
 * server/test/endpoint.ts's mockSession() only stubs `user.id` — this
 * endpoint also reads `session.user.email` for the connection's
 * googleAccountEmail, so this test needs its own richer stub.
 */
async function mockSessionWithEmail(userId: string, email: string) {
  const { auth } = (await import("#server/utils/auth")) as unknown as {
    auth: { api: { getSession: ReturnType<typeof vi.fn> } };
  };
  auth.api.getSession.mockResolvedValue({ user: { id: userId, email } });
}

async function stubGoogleClient(tokens: {
  access_token?: string;
  refresh_token?: string;
  scope?: string;
  expiry_date?: number;
}) {
  const { getOAuthClient } =
    (await import("#server/utils/gsc-oauth")) as unknown as {
      getOAuthClient: ReturnType<typeof vi.fn>;
    };
  getOAuthClient.mockResolvedValue({
    getToken: vi.fn().mockResolvedValue({ tokens }),
    setCredentials: vi.fn(),
  });
}

/** See oauth-start.get.characterization.itest.ts for why this is local. */

/** The sign-in cookie of the browser that started every flow here. */
const NONCE = "test-nonce";
const BROWSER_COOKIE = ["gsc", "analytics", "bing"]
  .map((purpose) => `rh_oauth_${purpose}=${NONCE}`)
  .join("; ");
const createOAuthState = (
  projectCuid: string,
  options: Parameters<typeof createUnboundState>[1] = {},
) => createUnboundState(projectCuid, { ...options, nonce: NONCE });

function callRedirectEndpoint(
  handler: EventHandler,
  options: { query?: Record<string, string> } = {},
): Promise<{ statusCode: number; location: string | undefined }> {
  const query = new URLSearchParams(options.query ?? {}).toString();
  const path = `/api/test${query ? `?${query}` : ""}`;
  const headers = new Map<string, string>();

  const event = {
    method: "GET",
    path,
    headers: new Headers({ cookie: BROWSER_COOKIE }),
    context: { params: {} },
    node: {
      req: {
        method: "GET",
        url: path,
        headers: { "content-type": "application/json", cookie: BROWSER_COOKIE },
      },
      res: {
        statusCode: 200,
        setHeader: (name: string, value: string) =>
          headers.set(name.toLowerCase(), value),
        getHeader: (name: string) => headers.get(name.toLowerCase()),
        removeHeader: (name: string) => headers.delete(name.toLowerCase()),
        end: () => undefined,
        writeHead: () => undefined,
      },
    },
  };

  return Promise.resolve(handler(event as unknown as H3Event)).then(() => ({
    statusCode: (event.node.res as { statusCode: number }).statusCode,
    location: headers.get("location"),
  }));
}

describeIntegration("GET /api/gsc/oauth-callback characterization", () => {
  let handler: typeof import("#server/api/gsc/oauth-callback.get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/gsc/oauth-callback.get")).default;
  });

  beforeEach(() => vi.clearAllMocks());

  it("redirects to login when not signed in", async () => {
    await withCleanDb(async () => {
      await mockSession(null);
      const result = await callRedirectEndpoint(handler, {
        query: { code: "irrelevant", state: "irrelevant" },
      });
      expect(result.location).toContain("/login?gsc=auth-required");
    });
  });

  it("redirects with the error query param when Google reports an error", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "oauth-cb-user-1" });
      await mockSession(user.id);
      const result = await callRedirectEndpoint(handler, {
        query: { error: "access_denied" },
      });
      expect(result.location).toContain("/dashboard?gsc=access_denied");
    });
  });

  it("names the project of a verified state after Google reports an error", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "oauth-cb-user-err" });
      await mockSession(user.id);
      const state = createOAuthState("proj-cuid-1", { onboarding: true });
      const result = await callRedirectEndpoint(handler, {
        query: { error: "access_denied", state },
      });
      const location = new URL(result.location!);
      expect(location.pathname).toBe("/dashboard");
      expect(Object.fromEntries(location.searchParams)).toEqual({
        gsc: "access_denied",
        project: "proj-cuid-1",
        onboarding: "1",
      });
    });
  });

  it("names no project when the state does not verify", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "oauth-cb-user-forged" });
      await mockSession(user.id);
      const result = await callRedirectEndpoint(handler, {
        query: { error: "access_denied", state: "forged.state" },
      });
      const location = new URL(result.location!);
      expect(Object.fromEntries(location.searchParams)).toEqual({
        gsc: "access_denied",
      });
    });
  });

  it("400s when code or state is missing", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "oauth-cb-user-2" });
      await mockSession(user.id);
      await expect(
        callRedirectEndpoint(handler, { query: { code: "abc" } }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });

  it("404s when the project in the state doesn't belong to the caller", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "oauth-cb-user-3" });
      const other = await makeUser({ id: "oauth-cb-other-user" });
      const project = await makeProject({
        userId: other.id,
        cuid: "oauth-cb-project-1",
      });
      await mockSession(user.id);
      const state = createOAuthState(project.cuid, {});

      await expect(
        callRedirectEndpoint(handler, { query: { code: "abc", state } }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it("redirects with gsc=missing-refresh-token when Google doesn't return a refresh token", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "oauth-cb-user-4" });
      const project = await makeProject({
        userId: user.id,
        cuid: "oauth-cb-project-2",
      });
      await mockSession(user.id);
      await stubGoogleClient({ access_token: "at" });
      const state = createOAuthState(project.cuid, {});

      const result = await callRedirectEndpoint(handler, {
        query: { code: "abc", state },
      });

      expect(result.location).toContain(
        `/project/${project.cuid}?gsc=missing-refresh-token`,
      );
    });
  });

  it("creates the connection and redirects to gsc-select on success, storing only encrypted tokens", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({
        id: "oauth-cb-user-5",
        email: "cb5@example.com",
      });
      const project = await makeProject({
        userId: user.id,
        cuid: "oauth-cb-project-3",
      });
      await mockSessionWithEmail(user.id, "cb5@example.com");
      await stubGoogleClient({
        access_token: "raw-access-token-value",
        refresh_token: "raw-refresh-token-value",
        scope: "https://www.googleapis.com/auth/webmasters.readonly",
        expiry_date: Date.now() + 3600_000,
      });
      const state = createOAuthState(project.cuid, { onboarding: true });

      const result = await callRedirectEndpoint(handler, {
        query: { code: "abc", state },
      });

      expect(result.location).toContain(
        `/project/${project.cuid}/gsc-select?connectionId=`,
      );
      expect(result.location).toContain("onboarding=1");

      const rows = await db
        .select()
        .from(gscConnections)
        .where(eq(gscConnections.userId, user.id));
      expect(rows).toHaveLength(1);
      expect(rows[0]!.googleAccountEmail).toBe("cb5@example.com");
      // Persisted values must never equal the raw token — only its
      // encrypted form is stored.
      expect(rows[0]!.accessTokenEncrypted).not.toBe("raw-access-token-value");
      expect(rows[0]!.refreshTokenEncrypted).not.toBe(
        "raw-refresh-token-value",
      );
      expect(rows[0]!.scopes).toEqual([
        "https://www.googleapis.com/auth/webmasters.readonly",
      ]);
    });
  });
});
