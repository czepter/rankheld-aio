// This test freezes server/api/admin/users/[id].patch.ts's current
// persisted-row behavior exactly as it behaves today. Sub-project 5 moves
// this endpoint's update onto the service layer; this test is the gate that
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

async function mockAdminSession(isAdmin: boolean) {
  const { auth } = (await import("#server/utils/auth")) as {
    auth: { api: { getSession: (...args: unknown[]) => unknown } };
  };
  (
    auth.api.getSession as unknown as {
      mockResolvedValue: (value: unknown) => void;
    }
  ).mockResolvedValue({
    session: { id: "admin-session" },
    user: { id: "admin-user", role: isAdmin ? "admin" : "member" },
  });
}

async function loadUser(id: string) {
  const [row] = await db.select().from(user).where(eq(user.id, id));
  return row ?? null;
}

describeIntegration("PATCH /api/admin/users/:id characterization", () => {
  let handler: typeof import("#server/api/admin/users/[id].patch").default;

  beforeAll(async () => {
    handler = (await import("#server/api/admin/users/[id].patch")).default;
  });

  it("updates name/email/role and returns { ok: true }", async () => {
    await withCleanDb(async () => {
      const target = await makeUser({ id: "users-patch-target" });

      await mockAdminSession(true);
      const result = await callEndpoint<{ ok: boolean }>(handler, {
        method: "PATCH",
        params: { id: target.id },
        body: {
          name: "New Name",
          email: "new-email@example.com",
          role: "admin",
        },
      });

      expect(result).toEqual({ ok: true });
      const persisted = await loadUser(target.id);
      expect(persisted).toMatchObject({
        name: "New Name",
        email: "new-email@example.com",
        role: "admin",
      });
    });
  });

  it("sets bannedAt on ban:true and clears it on unban:true; unban wins if both are set", async () => {
    await withCleanDb(async () => {
      const target = await makeUser({ id: "users-patch-ban" });

      await mockAdminSession(true);
      await callEndpoint(handler, {
        method: "PATCH",
        params: { id: target.id },
        body: { ban: true },
      });
      const banned = await loadUser(target.id);
      expect(banned?.bannedAt).not.toBeNull();

      await callEndpoint(handler, {
        method: "PATCH",
        params: { id: target.id },
        body: { ban: true, unban: true },
      });
      const unbanned = await loadUser(target.id);
      expect(unbanned?.bannedAt).toBeNull();
    });
  });

  it("skips the write entirely (does not bump updatedAt) when no field is provided", async () => {
    await withCleanDb(async () => {
      const target = await makeUser({ id: "users-patch-noop" });
      const before = await loadUser(target.id);

      await mockAdminSession(true);
      const result = await callEndpoint<{ ok: boolean }>(handler, {
        method: "PATCH",
        params: { id: target.id },
        body: {},
      });

      expect(result).toEqual({ ok: true });
      const after = await loadUser(target.id);
      expect(after?.updatedAt).toEqual(before?.updatedAt);
    });
  });

  it("400s on an invalid body (bad email)", async () => {
    await withCleanDb(async () => {
      const target = await makeUser({ id: "users-patch-400" });
      await mockAdminSession(true);
      await expect(
        callEndpoint(handler, {
          method: "PATCH",
          params: { id: target.id },
          body: { email: "not-an-email" },
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });

  it("400s when the id param is missing", async () => {
    await withCleanDb(async () => {
      await mockAdminSession(true);
      await expect(
        callEndpoint(handler, {
          method: "PATCH",
          params: {},
          body: { name: "X" },
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });

  it("403s a non-admin session before touching the database", async () => {
    await withCleanDb(async () => {
      const target = await makeUser({ id: "users-patch-403" });
      await mockAdminSession(false);
      await expect(
        callEndpoint(handler, {
          method: "PATCH",
          params: { id: target.id },
          body: { name: "Should Not Apply" },
        }),
      ).rejects.toMatchObject({ statusCode: 403 });

      const persisted = await loadUser(target.id);
      expect(persisted?.name).not.toBe("Should Not Apply");
    });
  });

  it("returns { ok: true } even when the id matches no user (no not-found check)", async () => {
    await withCleanDb(async () => {
      await mockAdminSession(true);
      const result = await callEndpoint<{ ok: boolean }>(handler, {
        method: "PATCH",
        params: { id: "does-not-exist" },
        body: { name: "Ghost" },
      });
      expect(result).toEqual({ ok: true });
    });
  });
});
