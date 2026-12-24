import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { accountQuotas } from "#server/db/schema.postgres";
import { callEndpoint, installNitroGlobals } from "#server/test/endpoint";
import {
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { SERP_DEPTH_OVER_LIMIT_CODE } from "~~/shared/utils/account-spend";
import {
  measurementsPerMonth,
  serpTaskUsd,
} from "~~/shared/utils/serp-cost-estimate";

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

  /** Planned month of `count` daily keywords at `depth`, as the cap check prices it. */
  const planUsd = (count: number, depth: number) =>
    count *
    measurementsPerMonth("high") *
    serpTaskUsd({ depth, hasOperator: false });

  /** Account "a" with ten daily keywords, a cap and optionally a depth of its own. */
  async function capped(capUsd: number | null, depth: number | null = null) {
    await world();
    await db.insert(accountQuotas).values({
      userId: "a",
      monthlySpendUsd: capUsd,
      serpDepth: depth,
    });
    const project = await makeProject({ userId: "a" });
    for (let i = 0; i < 10; i += 1) {
      const unit = await makeSerpKeyword({
        keyword: `taeglich ${i}`,
        normalizedKeyword: `taeglich ${i}`,
        fetchFrequency: "high",
      });
      await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: unit.id,
        keyword: `taeglich ${i}`,
        normalizedKeyword: `taeglich ${i}`,
        fetchFrequency: "high",
      });
    }
  }

  const depthOf = async (userId: string) =>
    (await db.select().from(accountQuotas)).find((row) => row.userId === userId)
      ?.serpDepth ?? null;

  it("takes a depth whose planned month stays just under the cap", async () => {
    await withCleanDb(async () => {
      // 10 daily keywords: 50 deep ≈ $1.096, the cap is $1.10.
      expect(planUsd(10, 50)).toBeLessThan(1.1);
      await capped(1.1, 30);
      expect(await write("a", { serpDepth: 50 })).toEqual(own(50));
    });
  });

  it("refuses a depth whose planned month goes over the cap, with plan and cap", async () => {
    await withCleanDb(async () => {
      await capped(1.1, 30);
      const refused = await write("a", { serpDepth: 60 }).catch(
        (error: unknown) => error,
      );
      expect(refused).toMatchObject({
        statusCode: 422,
        data: {
          code: SERP_DEPTH_OVER_LIMIT_CODE,
          plannedUsd: expect.closeTo(planUsd(10, 60), 6),
          limitUsd: 1.1,
        },
      });
      expect(await depthOf("a")).toBe(30);
    });
  });

  it("checks the instance value too when the own depth is cleared", async () => {
    await withCleanDb(async () => {
      // The instance depth is 40 here: ≈ $0.913 for the ten keywords.
      await capped(0.9, 30);
      await expect(write("a", { serpDepth: null })).rejects.toMatchObject({
        statusCode: 422,
        data: { code: SERP_DEPTH_OVER_LIMIT_CODE },
      });
      expect(await depthOf("a")).toBe(30);
    });
  });

  it("always lets the depth go down, also while the plan is already over the cap", async () => {
    await withCleanDb(async () => {
      // 100 deep ≈ $2.01 against a cap of $1.10; 60 is still over, but lower.
      await capped(1.1, 100);
      expect(planUsd(10, 60)).toBeGreaterThan(1.1);
      expect(await write("a", { serpDepth: 60 })).toEqual(own(60));
      expect(await write("a", { serpDepth: 10 })).toEqual(own(10));
    });
  });

  it("does not check an account without a cap", async () => {
    await withCleanDb(async () => {
      await capped(null, 10);
      expect(await write("a", { serpDepth: 100 })).toEqual(own(100));
      expect(await write("a", { serpDepth: null })).toEqual(own(null));
    });
  });
});
