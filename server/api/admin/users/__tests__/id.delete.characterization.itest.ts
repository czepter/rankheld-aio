// The HTTP contract of deleting an account: DELETE /api/admin/users/:id only
// accepts the request (RANKH-109); the deletion runs in the worker, see
// server/services/admin/__tests__/account-deletion.itest.ts.

import { afterAll, beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { user } from "#server/db/schema.postgres";
import {
  callEndpoint,
  callEndpointWithResponse,
  installNitroGlobals,
} from "#server/test/endpoint";
import { makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { eq } from "drizzle-orm";
import { queues } from "#server/workers/queues";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

async function mockAdminSession(adminId: string, isAdmin = true) {
  const { auth } = (await import("#server/utils/auth")) as {
    auth: { api: { getSession: (...args: unknown[]) => unknown } };
  };
  (
    auth.api.getSession as unknown as {
      mockResolvedValue: (value: unknown) => void;
    }
  ).mockResolvedValue({
    session: { id: "admin-session" },
    user: { id: adminId, role: isAdmin ? "admin" : "member" },
  });
}

async function loadUser(id: string) {
  const [row] = await db.select().from(user).where(eq(user.id, id));
  return row ?? null;
}

describeIntegration("DELETE /api/admin/users/:id characterization", () => {
  let handler: typeof import("#server/api/admin/users/[id].delete").default;

  let state: typeof import("#server/api/admin/users/[id]/deletion.get").default;
  let retry: typeof import("#server/api/admin/users/[id]/deletion/retry.post").default;

  beforeAll(async () => {
    handler = (await import("#server/api/admin/users/[id].delete")).default;
    state = (await import("#server/api/admin/users/[id]/deletion.get")).default;
    retry = (await import("#server/api/admin/users/[id]/deletion/retry.post"))
      .default;
  });

  afterAll(async () => {
    await queues.accountDelete.obliterate({ force: true });
  });

  it("accepts the deletion with 202 and reports it", async () => {
    await withCleanDb(async () => {
      await makeUser({ id: "users-delete-admin" });
      const target = await makeUser({
        id: "users-delete-target",
        email: "target@example.com",
      });

      await mockAdminSession("users-delete-admin");
      const params = { id: target.id };
      const deletion = {
        status: "pending",
        step: null,
        projectsTotal: 0,
        projectsDeleted: 0,
        googleRevoked: 0,
        googleRevokeFailed: 0,
        lastError: null,
        requestedAt: expect.any(Number),
        finishedAt: null,
      };
      const accepted = await callEndpointWithResponse(handler, {
        method: "DELETE",
        params,
        body: { confirmEmail: "target@example.com" },
      });
      expect(accepted.statusCode).toBe(202);
      expect(accepted.body).toEqual({ deletion });
      expect((await loadUser(target.id))?.bannedAt).not.toBeNull();

      await expect(callEndpoint(state, { params })).resolves.toEqual({
        impact: {
          projects: 0,
          keywords: 0,
          connections: {
            searchConsole: 0,
            analytics: 0,
            bing: 0,
            analyticsTokens: 0,
          },
          memberships: 0,
          apiKeys: 0,
        },
        deletion,
      });
      const retried = await callEndpointWithResponse(retry, {
        method: "POST",
        params,
      });
      expect(retried.statusCode).toBe(202);
      expect(retried.body).toEqual({ deletion });
    });
  });

  it("422s a confirmation that is not the account's address", async () => {
    await withCleanDb(async () => {
      await makeUser({ id: "users-delete-admin-4" });
      const target = await makeUser({ id: "users-delete-422" });
      await mockAdminSession("users-delete-admin-4");
      await expect(
        callEndpoint(handler, { method: "DELETE", params: { id: target.id } }),
      ).rejects.toMatchObject({
        statusCode: 422,
        statusMessage: "confirmation_mismatch",
      });
      expect((await loadUser(target.id))?.bannedAt).toBeNull();
      await expect(
        callEndpoint(state, { params: { id: "does-not-exist" } }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it("400s (self-delete) before touching the database, without a 404", async () => {
    await withCleanDb(async () => {
      const admin = await makeUser({ id: "users-delete-self" });

      await mockAdminSession(admin.id);
      await expect(
        callEndpoint(handler, { method: "DELETE", params: { id: admin.id } }),
      ).rejects.toMatchObject({
        statusCode: 400,
        statusMessage: "Cannot delete yourself",
      });

      expect(await loadUser(admin.id)).not.toBeNull();
    });
  });

  it("400s when the id param is missing", async () => {
    await withCleanDb(async () => {
      await makeUser({ id: "users-delete-admin-2" });
      await mockAdminSession("users-delete-admin-2");
      await expect(
        callEndpoint(handler, { method: "DELETE", params: {} }),
      ).rejects.toMatchObject({ statusCode: 400, statusMessage: "Missing id" });
    });
  });

  it("404s for an id with no matching user", async () => {
    await withCleanDb(async () => {
      await makeUser({ id: "users-delete-admin-3" });
      await mockAdminSession("users-delete-admin-3");
      await expect(
        callEndpoint(handler, {
          method: "DELETE",
          params: { id: "does-not-exist" },
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it("403s a non-admin session before touching the database", async () => {
    await withCleanDb(async () => {
      const target = await makeUser({ id: "users-delete-403-target" });
      await mockAdminSession("nonadmin-session-user", false);
      await expect(
        callEndpoint(handler, { method: "DELETE", params: { id: target.id } }),
      ).rejects.toMatchObject({ statusCode: 403 });

      expect(await loadUser(target.id)).not.toBeNull();
    });
  });
});
