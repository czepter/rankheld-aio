// Freezes server/api/gsc/oauth-start.get.ts's current behavior exactly.
// Sub-project 5 moves this endpoint onto the service layer; this test is
// the gate that move must reproduce byte-for-byte. No token value is
// asserted anywhere here — the endpoint only ever returns a redirect URL to
// Google's consent screen, never a token.

import { beforeAll, expect, it, vi } from "vitest";
import type { EventHandler, H3Event } from "h3";

import { installNitroGlobals, mockSession } from "#server/test/endpoint";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

/**
 * server/test/endpoint.ts's callEndpoint()/buildEvent() build a fake H3Event
 * good enough for JSON-returning endpoints, but this endpoint responds via
 * `sendRedirect`, which needs a real `res.end`/header capture that the
 * shared helper doesn't provide. Built locally (not added to the shared
 * helper) since only the two redirect-based GSC OAuth endpoints need it.
 */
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
    headers: new Headers(),
    context: { params: {} },
    node: {
      req: {
        method: "GET",
        url: path,
        headers: { "content-type": "application/json" },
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

describeIntegration("GET /api/gsc/oauth-start characterization", () => {
  let handler: typeof import("#server/api/gsc/oauth-start.get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/gsc/oauth-start.get")).default;
  });

  it("401s when not signed in", async () => {
    await withCleanDb(async () => {
      await mockSession(null);
      await expect(
        callRedirectEndpoint(handler, {
          query: { projectCuid: "does-not-matter" },
        }),
      ).rejects.toMatchObject({ statusCode: 401 });
    });
  });

  it("400s when projectCuid is missing", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "oauth-start-user-1" });
      await mockSession(user.id);
      await expect(
        callRedirectEndpoint(handler, { query: {} }),
      ).rejects.toMatchObject({
        statusCode: 400,
      });
    });
  });

  it("404s when the project doesn't exist or isn't owned by the caller", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "oauth-start-user-2" });
      await mockSession(user.id);
      await expect(
        callRedirectEndpoint(handler, {
          query: { projectCuid: "no-such-project" },
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it("409s when the project already has a GSC account and returnTo isn't settings-syncs", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "oauth-start-user-4" });
      const project = await makeProject({
        userId: user.id,
        cuid: "oauth-start-project-409",
      });
      const { makeGscProperty } = await import("#server/test/factories");
      await makeGscProperty({ projectId: project.id, userId: user.id });
      await mockSession(user.id);

      await expect(
        callRedirectEndpoint(handler, { query: { projectCuid: project.cuid } }),
      ).rejects.toMatchObject({ statusCode: 409 });
    });
  });

  it("redirects to a Google consent URL carrying the signed, base64 state for a fresh project", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "oauth-start-user-3" });
      const project = await makeProject({
        userId: user.id,
        cuid: "oauth-start-project-1",
      });
      await mockSession(user.id);

      const result = await callRedirectEndpoint(handler, {
        query: {
          projectCuid: project.cuid,
          onboarding: "1",
          returnTo: "settings-syncs",
        },
      });

      expect(result.statusCode).toBe(302);
      expect(result.location).toBeDefined();
      const url = new URL(result.location!);
      expect(url.origin).toBe("https://accounts.google.com");
      expect(url.searchParams.get("access_type")).toBe("offline");
      expect(url.searchParams.get("prompt")).toBe("consent");
      expect(url.searchParams.get("scope")).toContain("webmasters.readonly");
      // The state param carries the signed payload — only its shape and the
      // (non-secret) projectCuid it decodes to are asserted, never a token.
      const state = url.searchParams.get("state")!;
      const [payloadB64] = state.split(".");
      const payload = JSON.parse(
        Buffer.from(payloadB64!, "base64").toString("utf-8"),
      );
      expect(payload).toMatchObject({
        projectCuid: project.cuid,
        onboarding: true,
        returnTo: "settings-syncs",
      });
    });
  });
});
