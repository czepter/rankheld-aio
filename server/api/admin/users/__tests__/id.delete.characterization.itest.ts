// This test freezes server/api/admin/users/[id].delete.ts's current
// persisted-row behavior exactly as it behaves today. Sub-project 5 moves
// this endpoint's delete onto the service layer; this test is the gate that
// move must reproduce byte-for-byte.

import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { user } from "#server/db/schema.postgres";
import { callEndpoint, installNitroGlobals } from "#server/test/endpoint";
import { makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { eq } from "drizzle-orm";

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

  beforeAll(async () => {
    handler = (await import("#server/api/admin/users/[id].delete")).default;
  });

  it("deletes the target user and returns { ok: true }", async () => {
    await withCleanDb(async () => {
      await makeUser({ id: "users-delete-admin" });
      const target = await makeUser({ id: "users-delete-target" });

      await mockAdminSession("users-delete-admin");
      const result = await callEndpoint<{ ok: boolean }>(handler, {
        method: "DELETE",
        params: { id: target.id },
      });

      expect(result).toEqual({ ok: true });
      expect(await loadUser(target.id)).toBeNull();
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
