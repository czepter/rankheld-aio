import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { user as userTable } from "#server/db/schema.postgres";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { callEndpoint, installNitroGlobals } from "#server/test/endpoint";
import {
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

async function mockSession(id: string, role: "admin" | "member") {
  const { auth } = (await import("#server/utils/auth")) as {
    auth: { api: { getSession: unknown } };
  };
  (
    auth.api.getSession as unknown as {
      mockResolvedValue: (value: unknown) => void;
    }
  ).mockResolvedValue({ session: { id: "s" }, user: { id, role } });
}

async function world() {
  await db.insert(userTable).values({
    id: "admin-1",
    name: "Admin",
    email: "admin@example.com",
    emailVerified: true,
    role: "admin",
  });
  const owner = await makeUser({ id: "quota-route-owner" });
  const project = await makeProject({ userId: owner.id });
  const unit = await makeSerpKeyword({
    keyword: "paused",
    normalizedKeyword: "paused",
  });
  const tracked = await makeTrackedKeyword({
    projectId: project.id,
    serpKeywordId: unit.id,
    keyword: "paused",
    normalizedKeyword: "paused",
    active: false,
    fetchFrequency: "high",
  });
  await mockSession("admin-1", "admin");
  return { owner, project, tracked };
}

describeIntegration("account quota routes", () => {
  let get: typeof import("#server/api/admin/users/[id]/quota.get").default;
  let put: typeof import("#server/api/admin/users/[id]/quota.put").default;
  let getSpend: typeof import("#server/api/admin/users/[id]/spend-limit.get").default;
  let putSpend: typeof import("#server/api/admin/users/[id]/spend-limit.put").default;
  let patchRow: typeof import("#server/api/admin/dataforseo/tracked-keywords/[id].patch").default;
  let bulkActive: typeof import("#server/api/projects/[cuid]/tracked-keywords/bulk-active.post").default;

  beforeAll(async () => {
    get = (await import("#server/api/admin/users/[id]/quota.get")).default;
    put = (await import("#server/api/admin/users/[id]/quota.put")).default;
    getSpend = (await import("#server/api/admin/users/[id]/spend-limit.get"))
      .default;
    putSpend = (await import("#server/api/admin/users/[id]/spend-limit.put"))
      .default;
    patchRow = (
      await import("#server/api/admin/dataforseo/tracked-keywords/[id].patch")
    ).default;
    bulkActive = (
      await import("#server/api/projects/[cuid]/tracked-keywords/bulk-active.post")
    ).default;
  });

  const putQuota = (id: string, body: unknown) =>
    callEndpoint(put, { method: "PUT", params: { id }, body });

  it("reads and sets an account's quota", async () => {
    await withCleanDb(async () => {
      const { owner } = await world();
      const params = { id: owner.id };
      expect(await callEndpoint(get, { params })).toEqual({
        weeklyMeasurements: null,
        used: 0,
      });
      expect(await putQuota(owner.id, { weeklyMeasurements: 70 })).toEqual({
        weeklyMeasurements: 70,
        used: 0,
      });
      expect(await putQuota(owner.id, { weeklyMeasurements: null })).toEqual({
        weeklyMeasurements: null,
        used: 0,
      });
    });
  });

  it("refuses non-admins, unknown users and invalid bodies", async () => {
    await withCleanDb(async () => {
      const { owner } = await world();
      for (const body of [
        {},
        { weeklyMeasurements: -1 },
        { weeklyMeasurements: 1.5 },
        { weeklyMeasurements: 1_000_001 },
        { weeklyMeasurements: "5" },
        { weeklyMeasurements: 5, monthlySpendUsd: 1 },
      ]) {
        await expect(putQuota(owner.id, body)).rejects.toMatchObject({
          statusCode: 400,
        });
      }
      await expect(
        putQuota("nobody", { weeklyMeasurements: 5 }),
      ).rejects.toMatchObject({ statusCode: 404 });
      await expect(
        callEndpoint(get, { params: { id: "nobody" } }),
      ).rejects.toMatchObject({ statusCode: 404 });

      await mockSession(owner.id, "member");
      await expect(
        callEndpoint(get, { params: { id: owner.id } }),
      ).rejects.toMatchObject({ statusCode: 403 });
      await expect(
        putQuota(owner.id, { weeklyMeasurements: null }),
      ).rejects.toMatchObject({ statusCode: 403 });
    });
  });

  it("answers 409 with the figures on the routes that activate", async () => {
    await withCleanDb(async () => {
      const { owner, project, tracked } = await world();
      await putQuota(owner.id, { weeklyMeasurements: 3 });
      const refused = {
        statusCode: 409,
        data: {
          code: "measurement_quota_exceeded",
          used: 0,
          requested: 7,
          limit: 3,
          free: 3,
        },
      };
      const [row] = await trackedKeywordRepo.listByProject(project.id);
      await expect(
        callEndpoint(patchRow, {
          method: "PATCH",
          params: { id: String(row!.id) },
          body: { active: true },
        }),
      ).rejects.toMatchObject(refused);
      await expect(
        callEndpoint(patchRow, {
          method: "PATCH",
          params: { id: "999999" },
          body: { active: true },
        }),
      ).rejects.toMatchObject({ statusCode: 404 });

      await mockSession(owner.id, "member");
      await expect(
        callEndpoint(bulkActive, {
          params: { cuid: project.cuid },
          body: { ids: [tracked.cuid], active: true },
        }),
      ).rejects.toMatchObject(refused);
    });
  });

  it("sets the spend cap and the measurement quota without touching each other", async () => {
    await withCleanDb(async () => {
      const { owner } = await world();
      const params = { id: owner.id };
      const putCap = (id: string, body: unknown) =>
        callEndpoint(putSpend, { method: "PUT", params: { id }, body });

      expect(await callEndpoint(getSpend, { params })).toEqual({
        monthlySpendUsd: null,
        spentUsd: 0,
        remainingPlannedUsd: 0,
      });
      await putQuota(owner.id, { weeklyMeasurements: 70 });
      await putCap(owner.id, { monthlySpendUsd: 1.5 });
      await putQuota(owner.id, { weeklyMeasurements: 80 });
      expect(await callEndpoint(getSpend, { params })).toMatchObject({
        monthlySpendUsd: 1.5,
      });
      await putCap(owner.id, { monthlySpendUsd: null });
      expect(await callEndpoint(get, { params })).toMatchObject({
        weeklyMeasurements: 80,
      });

      for (const body of [
        {},
        { monthlySpendUsd: -1 },
        { monthlySpendUsd: 1.005 },
        { monthlySpendUsd: 1_000_001 },
        { monthlySpendUsd: "5" },
        { monthlySpendUsd: 1, weeklyMeasurements: 5 },
      ]) {
        await expect(putCap(owner.id, body)).rejects.toMatchObject({
          statusCode: 400,
        });
      }
      await expect(
        putCap("nobody", { monthlySpendUsd: 5 }),
      ).rejects.toMatchObject({ statusCode: 404 });

      await mockSession(owner.id, "member");
      await expect(callEndpoint(getSpend, { params })).rejects.toMatchObject({
        statusCode: 403,
      });
    });
  });
});
