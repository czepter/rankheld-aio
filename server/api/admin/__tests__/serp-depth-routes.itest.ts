import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { accountQuotas } from "#server/db/schema.postgres";
import { callEndpoint, installNitroGlobals } from "#server/test/endpoint";
import { makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

async function mockSession(id: string | null, role: "admin" | "user") {
  const { auth } = (await import("#server/utils/auth")) as unknown as {
    auth: { api: { getSession: ReturnType<typeof vi.fn> } };
  };
  auth.api.getSession.mockResolvedValue(
    id ? { session: { id: "s" }, user: { id, role } } : null,
  );
}

async function world() {
  await makeUser({ id: "admin-1", email: "admin@example.com" });
  await makeUser({ id: "a", email: "a@example.com" });
  await makeUser({ id: "b", email: "b@example.com" });
  await mockSession("admin-1", "admin");
}

describeIntegration("account SERP depth routes", () => {
  let get: typeof import("#server/api/admin/users/[id]/serp-depth.get").default;
  let put: typeof import("#server/api/admin/users/[id]/serp-depth.put").default;

  beforeAll(async () => {
    vi.stubEnv("DATAFORSEO_SERP_DEPTH", "40");
    get = (await import("#server/api/admin/users/[id]/serp-depth.get")).default;
    put = (await import("#server/api/admin/users/[id]/serp-depth.put")).default;
  });

  const read = (id: string) => callEndpoint(get, { params: { id } });
  const write = (id: string, body: unknown) =>
    callEndpoint(put, { method: "PUT", params: { id }, body });
  const own = (serpDepth: number | null) => ({
    serpDepth,
    instanceSerpDepth: 40,
    effectiveSerpDepth: serpDepth ?? 40,
  });

  it("sets and clears one account without touching another", async () => {
    await withCleanDb(async () => {
      await world();
      expect(await read("a")).toEqual(own(null));
      expect(await write("a", { serpDepth: 50 })).toEqual(own(50));
      expect(await read("b")).toEqual(own(null));
      await write("b", { serpDepth: 10 });
      expect(await write("a", { serpDepth: null })).toEqual(own(null));
      expect(await read("b")).toEqual(own(10));
    });
  });

  it("refuses invalid values, unknown users and non-admins", async () => {
    await withCleanDb(async () => {
      await world();
      for (const body of [
        {},
        { serpDepth: 0 },
        { serpDepth: 25 },
        { serpDepth: 110 },
        { serpDepth: "30" },
        { serpDepth: 30, weeklyMeasurements: 5 },
      ]) {
        await expect(write("a", body)).rejects.toMatchObject({
          statusCode: 400,
        });
      }
      await expect(write("nobody", { serpDepth: 30 })).rejects.toMatchObject({
        statusCode: 404,
      });
      await expect(read("nobody")).rejects.toMatchObject({ statusCode: 404 });

      for (const [id, status] of [
        [null, 401],
        ["a", 403],
      ] as const) {
        await mockSession(id, "user");
        await expect(read("a")).rejects.toMatchObject({ statusCode: status });
        await expect(write("a", { serpDepth: 100 })).rejects.toMatchObject({
          statusCode: status,
        });
      }
      expect(await db.select().from(accountQuotas)).toEqual([]);
    });
  });
});
