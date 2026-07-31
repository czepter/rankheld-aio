// This test freezes server/api/admin/users/[id].get.ts's current response
// contract exactly as it behaves today. Sub-project 5 moves this endpoint's
// query onto the service layer; this test is the gate that move must
// reproduce byte-for-byte.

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

describeIntegration("GET /api/admin/users/:id characterization", () => {
  let handler: typeof import("#server/api/admin/users/[id].get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/admin/users/[id].get")).default;
  });

  it("returns the user with epoch-ms bannedAt/createdAt", async () => {
    await withCleanDb(async () => {
      const target = await makeUser({
        id: "users-get-target",
        email: "users-get-target@example.com",
      });
      await db
        .update(user)
        .set({
          role: "admin",
          bannedAt: new Date("2026-06-01T00:00:00.000Z"),
        })
        .where(eq(user.id, target.id));

      await mockAdminSession(true);
      const result = await callEndpoint<Record<string, unknown>>(handler, {
        params: { id: target.id },
      });

      expect(result).toMatchObject({
        id: target.id,
        email: "users-get-target@example.com",
        role: "admin",
        bannedAt: new Date("2026-06-01T00:00:00.000Z").getTime(),
      });
      expect(typeof result.createdAt).toBe("number");
    });
  });

  it("returns bannedAt: null when the user isn't banned", async () => {
    await withCleanDb(async () => {
      const target = await makeUser({ id: "users-get-unbanned" });
      await mockAdminSession(true);

      const result = await callEndpoint<Record<string, unknown>>(handler, {
        params: { id: target.id },
      });

      expect(result.bannedAt).toBeNull();
    });
  });

  it("400s when the id param is missing", async () => {
    await withCleanDb(async () => {
      await mockAdminSession(true);
      await expect(
        callEndpoint(handler, { params: {} }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });

  it("404s for an id with no matching user", async () => {
    await withCleanDb(async () => {
      await mockAdminSession(true);
      await expect(
        callEndpoint(handler, { params: { id: "does-not-exist" } }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  it("403s a non-admin session", async () => {
    await withCleanDb(async () => {
      const target = await makeUser({ id: "users-get-403-target" });
      await mockAdminSession(false);
      await expect(
        callEndpoint(handler, { params: { id: target.id } }),
      ).rejects.toMatchObject({ statusCode: 403 });
    });
  });
});
