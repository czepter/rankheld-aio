import { beforeAll, expect, it, vi } from "vitest";

import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { hashInvitationToken } from "#server/services/teams/invitation-token";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import {
  makeProject,
  makeProjectInvitation,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

type Handler = Parameters<typeof callEndpoint>[0];
let acceptRoute: Handler;
let previewRoute: Handler;

beforeAll(async () => {
  acceptRoute = (await import("../accept.post")).default;
  previewRoute = (await import("../[token].get")).default;
});

const failure = async (promise: Promise<unknown>) =>
  (await promise.then(
    () => null,
    (error: unknown) => error,
  )) as { statusCode?: number; data?: { code?: string } } | null;

async function setup(flag = true) {
  const owner = await makeUser({ id: "rt-owner" });
  const guest = await makeUser({ id: "rt-guest", email: "guest@example.com" });
  const other = await makeUser({ id: "rt-other", email: "other@example.com" });
  const project = await makeProject({ userId: owner.id, cuid: "rt-project" });
  await updateInstanceSettings(owner.id, { "teams.enabled": flag });
  await makeProjectInvitation({
    projectId: project.id,
    email: "guest@example.com",
    tokenSha256: hashInvitationToken("route-token"),
  });
  return { owner, guest, other, project };
}

describeIntegration("invitation routes", () => {
  it("shows the preview without a session", async () => {
    await withCleanDb(async () => {
      await setup();
      await mockSession(null);
      const body = (await callEndpoint(previewRoute, {
        method: "GET",
        params: { token: "route-token" },
      })) as { status: string; email: string };
      expect(body).toMatchObject({
        status: "pending",
        email: "guest@example.com",
      });
    });
  });

  it("needs a session to accept", async () => {
    await withCleanDb(async () => {
      await setup();
      await mockSession(null);
      const error = await failure(
        callEndpoint(acceptRoute, {
          method: "POST",
          body: { token: "route-token" },
        }),
      );
      expect(error?.statusCode).toBe(401);
    });
  });

  it("refuses a wrong account with its code and accepts the right one", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      await mockSession(w.other.id);
      const wrong = await failure(
        callEndpoint(acceptRoute, {
          method: "POST",
          body: { token: "route-token" },
        }),
      );
      expect(wrong).toMatchObject({
        statusCode: 403,
        data: { code: "invitation_email_mismatch" },
      });

      await mockSession(w.guest.id);
      const ok = (await callEndpoint(acceptRoute, {
        method: "POST",
        body: { token: "route-token" },
      })) as { role: string; project: { cuid: string } };
      expect(ok).toMatchObject({
        role: "viewer",
        project: { cuid: "rt-project" },
      });

      const again = await failure(
        callEndpoint(acceptRoute, {
          method: "POST",
          body: { token: "route-token" },
        }),
      );
      expect(again).toMatchObject({
        statusCode: 409,
        data: { code: "invitation_used" },
      });
    });
  });

  it("rejects a body without a token", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      await mockSession(w.guest.id);
      const error = await failure(
        callEndpoint(acceptRoute, { method: "POST", body: {} }),
      );
      expect(error?.statusCode).toBe(400);
    });
  });

  it("answers 404 on both routes while teams are off", async () => {
    await withCleanDb(async () => {
      const w = await setup(false);
      await mockSession(w.guest.id);
      const preview = await failure(
        callEndpoint(previewRoute, {
          method: "GET",
          params: { token: "route-token" },
        }),
      );
      const accept = await failure(
        callEndpoint(acceptRoute, {
          method: "POST",
          body: { token: "route-token" },
        }),
      );
      expect(preview?.statusCode).toBe(404);
      expect(accept?.statusCode).toBe(404);
    });
  });
});
