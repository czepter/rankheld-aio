// The Bing OAuth endpoints end to end: the consent redirect, the callback that
// stores an encrypted connection, and the site list. Bing is a fake behind the
// real safeFetch; no test asserts on a token value other than "not stored in
// the clear".

import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { EventHandler, H3Event } from "h3";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { bingConnections } from "#server/db/schema.postgres";
import { installNitroGlobals, mockSession } from "#server/test/endpoint";
import {
  fakeBingServer,
  bingFixtures,
  resetBingFakes,
} from "#server/test/bing-fake-server";
import {
  makeBingConnection,
  makeBingSite,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { createBingOAuthState as createUnboundBingState } from "#server/utils/bing-oauth";
import { createOAuthState as createUnboundGscState } from "#server/utils/gsc-oauth";
import { createGaOAuthState as createUnboundGaState } from "#server/utils/ga-oauth";
import { encryptToken } from "#server/utils/google-oauth";

// Hoisted above the imports by Vitest, so env.ts sees these values.
vi.hoisted(() => {
  process.env.BING_CLIENT_ID ??= "test-bing-client";
  process.env.BING_CLIENT_SECRET ??= "test-bing-secret";
  process.env.OAUTH_STATE_SECRET ??= "test-oauth-state-secret";
  process.env.BETTER_AUTH_URL ??= "http://localhost:9999";
});

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));
vi.mock("#server/utils/bing-sync", () => ({ enqueueBingSync: vi.fn() }));

async function mockSessionWithEmail(userId: string, email: string) {
  const { auth } = (await import("#server/utils/auth")) as unknown as {
    auth: { api: { getSession: ReturnType<typeof vi.fn> } };
  };
  auth.api.getSession.mockResolvedValue({ user: { id: userId, email } });
}

/** The sign-in cookie of the browser that started every flow here. */
const NONCE = "test-nonce";
const BROWSER_COOKIE = ["gsc", "analytics", "bing"]
  .map((purpose) => `rh_oauth_${purpose}=${NONCE}`)
  .join("; ");
const createBingOAuthState = (
  projectCuid: string,
  options: Parameters<typeof createUnboundBingState>[1] = {},
) => createUnboundBingState(projectCuid, { ...options, nonce: NONCE });
const createOAuthState = (projectCuid: string, options = {}) =>
  createUnboundGscState(projectCuid, { ...options, nonce: NONCE });
const createGaOAuthState = (projectCuid: string, options = {}) =>
  createUnboundGaState(projectCuid, { ...options, nonce: NONCE });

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

function tokenAnswer(body: Record<string, unknown>) {
  return fakeBingServer((request) =>
    request.methodName === "token" ? { body } : { status: 404 },
  );
}

describeIntegration("Bing OAuth endpoints", () => {
  let start: typeof import("#server/api/bing/oauth-start.get").default;
  let callback: typeof import("#server/api/bing/oauth-callback.get").default;
  let sites: typeof import("#server/api/bing/connections/[id]/sites.get").default;

  beforeAll(async () => {
    start = (await import("#server/api/bing/oauth-start.get")).default;
    callback = (await import("#server/api/bing/oauth-callback.get")).default;
    sites = (await import("#server/api/bing/connections/[id]/sites.get"))
      .default;
  });

  beforeEach(() => vi.clearAllMocks());
  afterEach(() => resetBingFakes());

  it("start: 401 without a session, 400 without projectCuid", async () => {
    await withCleanDb(async () => {
      await mockSession(null);
      await expect(
        callRedirectEndpoint(start, { query: { projectCuid: "x" } }),
      ).rejects.toMatchObject({ statusCode: 401 });

      const user = await makeUser({ id: "bing-start-user-1" });
      await mockSession(user.id);
      await expect(callRedirectEndpoint(start)).rejects.toMatchObject({
        statusCode: 400,
      });
    });
  });

  it("start: 404 for a project the caller does not own", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "bing-start-user-2" });
      const other = await makeUser({ id: "bing-start-other" });
      const project = await makeProject({ userId: other.id });
      await mockSession(user.id);
      await expect(
        callRedirectEndpoint(start, { query: { projectCuid: project.cuid } }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it("start: 409 when the project has a site, unless returnTo is settings-bing", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "bing-start-user-3" });
      const project = await makeProject({ userId: user.id });
      await makeBingSite({ projectId: project.id });
      await mockSession(user.id);

      await expect(
        callRedirectEndpoint(start, { query: { projectCuid: project.cuid } }),
      ).rejects.toMatchObject({ statusCode: 409 });

      const result = await callRedirectEndpoint(start, {
        query: { projectCuid: project.cuid, returnTo: "settings-bing" },
      });
      expect(result.statusCode).toBe(302);
    });
  });

  it("start: redirects to Bing with scope, redirect uri and a signed bing state", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "bing-start-user-4" });
      const project = await makeProject({ userId: user.id });
      await mockSession(user.id);

      const result = await callRedirectEndpoint(start, {
        query: { projectCuid: project.cuid, returnTo: "settings-bing" },
      });

      expect(result.statusCode).toBe(302);
      const url = new URL(result.location!);
      expect(`${url.origin}${url.pathname}`).toBe(
        "https://www.bing.com/webmasters/OAuth/authorize",
      );
      expect(url.searchParams.get("client_id")).toBe("test-bing-client");
      expect(url.searchParams.get("response_type")).toBe("code");
      expect(url.searchParams.get("scope")).toBe("webmaster.manage");
      expect(url.searchParams.get("redirect_uri")).toBe(
        `${process.env.BETTER_AUTH_URL}/api/bing/oauth-callback`,
      );
      const payload = JSON.parse(
        Buffer.from(
          url.searchParams.get("state")!.split(".")[0]!,
          "base64",
        ).toString("utf-8"),
      );
      expect(payload).toMatchObject({
        projectCuid: project.cuid,
        purpose: "bing",
        returnTo: "settings-bing",
      });
    });
  });

  it("start: drops this user's abandoned connections", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "bing-start-user-5" });
      const project = await makeProject({ userId: user.id });
      const stale = await makeBingConnection({ userId: user.id });
      const fresh = await makeBingConnection({ userId: user.id });
      await db
        .update(bingConnections)
        .set({ createdAt: new Date(Date.now() - 2 * 3600_000) })
        .where(eq(bingConnections.id, stale.id));
      await mockSession(user.id);

      await callRedirectEndpoint(start, {
        query: { projectCuid: project.cuid },
      });

      const left = await db.select().from(bingConnections);
      expect(left.map((row) => row.id)).toEqual([fresh.id]);
    });
  });

  it("callback: redirects to login without a session and passes provider errors on", async () => {
    await withCleanDb(async () => {
      await mockSession(null);
      const loggedOut = await callRedirectEndpoint(callback, {
        query: { code: "x", state: "y" },
      });
      expect(loggedOut.location).toContain("/login?bing=auth-required");

      const user = await makeUser({ id: "bing-cb-user-1" });
      await mockSession(user.id);
      const denied = await callRedirectEndpoint(callback, {
        query: { error: "access_denied" },
      });
      expect(denied.location).toContain("/dashboard?bing=access_denied");
    });
  });

  it("callback: 400 when code or state is missing", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "bing-cb-user-2" });
      await mockSession(user.id);
      await expect(
        callRedirectEndpoint(callback, { query: { code: "abc" } }),
      ).rejects.toMatchObject({ statusCode: 400 });
      await expect(
        callRedirectEndpoint(callback, { query: { state: "abc" } }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });

  it("callback: rejects a state issued for Search Console or Analytics", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "bing-cb-user-3" });
      const project = await makeProject({ userId: user.id });
      await mockSession(user.id);
      for (const state of [
        createOAuthState(project.cuid, {}),
        createGaOAuthState(project.cuid, {}),
      ]) {
        const result = await callRedirectEndpoint(callback, {
          query: { code: "abc", state },
        });
        expect(result.location).toContain("/dashboard?bing=sign-in-expired");
      }
      expect(await db.select().from(bingConnections)).toHaveLength(0);
    });
  });

  it("callback: 404 when the project in the state belongs to someone else", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "bing-cb-user-4" });
      const other = await makeUser({ id: "bing-cb-other" });
      const project = await makeProject({ userId: other.id });
      await mockSession(user.id);
      const state = createBingOAuthState(project.cuid);
      await expect(
        callRedirectEndpoint(callback, { query: { code: "abc", state } }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it("callback: a missing refresh token redirects to the settings page and stores nothing", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "bing-cb-user-5" });
      const project = await makeProject({ userId: user.id });
      await mockSessionWithEmail(user.id, "cb5@example.com");
      tokenAnswer({
        access_token: "at",
        token_type: "bearer",
        expires_in: 3599,
      });

      const result = await callRedirectEndpoint(callback, {
        query: { code: "abc", state: createBingOAuthState(project.cuid) },
      });

      expect(result.location).toContain(
        `/project/${project.cuid}/settings/search-console?bing=missing-refresh-token`,
      );
      expect(await db.select().from(bingConnections)).toHaveLength(0);
    });
  });

  it("callback: stores an encrypted connection and redirects to bing-select", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({
        id: "bing-cb-user-6",
        email: "cb6@example.com",
      });
      const project = await makeProject({ userId: user.id });
      await mockSessionWithEmail(user.id, "cb6@example.com");
      const server = tokenAnswer({
        access_token: "raw-access-token-value",
        refresh_token: "raw-refresh-token-value",
        token_type: "bearer",
        expires_in: 3599,
      });

      const result = await callRedirectEndpoint(callback, {
        query: {
          code: "the-code",
          state: createBingOAuthState(project.cuid, {
            returnTo: "settings-bing",
          }),
        },
      });

      const rows = await db
        .select()
        .from(bingConnections)
        .where(eq(bingConnections.userId, user.id));
      expect(rows).toHaveLength(1);
      expect(result.location).toContain(
        `/project/${project.cuid}/bing-select?connectionId=${rows[0]!.id}`,
      );
      expect(result.location).toContain("returnTo=settings-bing");
      // The redirect carries ids only, never a token.
      expect(result.location).not.toContain("raw-");

      expect(rows[0]!.accountEmail).toBe("cb6@example.com");
      expect(rows[0]!.accessTokenEncrypted).not.toBe("raw-access-token-value");
      expect(rows[0]!.refreshTokenEncrypted).not.toBe(
        "raw-refresh-token-value",
      );
      expect(rows[0]!.scopes).toEqual(["webmaster.manage"]);
      expect(rows[0]!.expiresAt.getTime()).toBeGreaterThan(Date.now());

      const form = server.requests[0]!.params;
      expect(form.get("grant_type")).toBe("authorization_code");
      expect(form.get("code")).toBe("the-code");
      expect(form.get("redirect_uri")).toBe(
        `${process.env.BETTER_AUTH_URL}/api/bing/oauth-callback`,
      );
    });
  });

  it("callback: a rejected code is a 400 and stores nothing", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "bing-cb-user-7" });
      const project = await makeProject({ userId: user.id });
      await mockSessionWithEmail(user.id, "cb7@example.com");
      fakeBingServer(() => ({ status: 400, body: { error: "invalid_grant" } }));

      await expect(
        callRedirectEndpoint(callback, {
          query: { code: "stale", state: createBingOAuthState(project.cuid) },
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(await db.select().from(bingConnections)).toHaveLength(0);
    });
  });

  it("sites: lists the account's sites with a suggestion for the project", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "bing-sites-user-1" });
      const project = await makeProject({
        userId: user.id,
        rootUrl: "https://example.com",
      });
      const [connection] = await db
        .insert(bingConnections)
        .values({
          cuid: "bing-sites-conn-1",
          userId: user.id,
          accountEmail: "sites@example.com",
          accessTokenEncrypted: await encryptToken("live-access"),
          refreshTokenEncrypted: await encryptToken("live-refresh"),
          scopes: ["webmaster.manage"],
          expiresAt: new Date(Date.now() + 3600_000),
        })
        .returning({ id: bingConnections.id });
      await mockSession(user.id);
      fakeBingServer((request) =>
        request.methodName === "GetUserSites"
          ? {
              body: bingFixtures.sites([
                { url: "https://other.test/" },
                { url: "https://www.example.com/" },
              ]),
            }
          : { status: 404 },
      );

      const { callEndpoint } = await import("#server/test/endpoint");
      const answer = await callEndpoint<{
        sites: { siteUrl: string; verified: boolean }[];
        suggestedSiteUrl: string | null;
      }>(sites, {
        params: { id: String(connection!.id) },
        query: { projectCuid: project.cuid },
      });

      expect(answer.sites.map((site) => site.siteUrl)).toEqual([
        "https://other.test/",
        "https://www.example.com/",
      ]);
      expect(answer.suggestedSiteUrl).toBe("https://www.example.com/");
      expect(JSON.stringify(answer)).not.toContain("live-");
    });
  });

  it("sites: 404 for a connection of another user, 400 for a bad id, 401 without session", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "bing-sites-user-2" });
      const other = await makeUser({ id: "bing-sites-other" });
      const connection = await makeBingConnection({ userId: other.id });
      const { callEndpoint } = await import("#server/test/endpoint");

      await mockSession(user.id);
      await expect(
        callEndpoint(sites, { params: { id: String(connection.id) } }),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        callEndpoint(sites, { params: { id: "abc" } }),
      ).rejects.toMatchObject({ statusCode: 400 });

      await mockSession(null);
      await expect(
        callEndpoint(sites, { params: { id: "1" } }),
      ).rejects.toMatchObject({ statusCode: 401 });
    });
  });
});
