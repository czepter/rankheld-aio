import { beforeAll, expect, it, vi } from "vitest";

import * as providerCostRepo from "#server/repositories/provider-cost.repo";
import * as spendReservationRepo from "#server/repositories/spend-reservation.repo";
import { callEndpoint, installNitroGlobals } from "#server/test/endpoint";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

async function mockSession(isAdmin: boolean) {
  const { auth } = (await import("#server/utils/auth")) as {
    auth: { api: { getSession: (...args: unknown[]) => unknown } };
  };
  (
    auth.api.getSession as unknown as {
      mockResolvedValue: (value: unknown) => void;
    }
  ).mockResolvedValue({
    session: { id: "s" },
    user: { id: "u", role: isAdmin ? "admin" : "member" },
  });
}

const { getProjectSpend } =
  await import("#server/services/spend/project-spend");

describeIntegration("GET /api/admin/provider-costs", () => {
  let handler: typeof import("#server/api/admin/provider-costs.get").default;

  beforeAll(async () => {
    handler = (await import("#server/api/admin/provider-costs.get")).default;
  });

  it("403s a non-admin session", async () => {
    await withCleanDb(async () => {
      await mockSession(false);
      await expect(callEndpoint(handler)).rejects.toMatchObject({
        statusCode: 403,
      });
    });
  });

  it("returns an empty month report for an admin", async () => {
    await withCleanDb(async () => {
      await mockSession(true);
      const report = await callEndpoint<{
        period: string;
        actualUsd: number;
        projects: unknown[];
      }>(handler);
      expect(report).toMatchObject({
        period: "month",
        actualUsd: 0,
        projects: [],
      });
    });
  });

  it("400s an unknown period", async () => {
    await withCleanDb(async () => {
      await mockSession(true);
      await expect(
        callEndpoint(handler, { query: { period: "year" } }),
      ).rejects.toMatchObject({ statusCode: 400 });
    });
  });

  it("counts the running month like the project's owner sees it", async () => {
    await withCleanDb(async () => {
      await mockSession(true);
      const owner = await makeUser();
      const project = await makeProject({
        userId: owner.id,
        rootUrl: "https://example.com",
      });
      const now = new Date();
      const day = now.toISOString().slice(0, 10);
      await providerCostRepo.addCostDaily({
        day,
        projectId: project.id,
        provider: "dataforseo",
        feature: "rank_tracking",
        chargedUsd: 2,
        calls: 3,
        cachedCalls: 0,
      });
      await providerCostRepo.addActualDaily({
        day,
        scope: "project",
        provider: "dataforseo",
        feature: "rank_tracking",
        costUsd: 1.5,
        calls: 3,
        cachedCalls: 0,
      });
      await spendReservationRepo.insert({
        projectId: project.id,
        ownerId: null,
        userId: owner.id,
        feature: "rank_tracking",
        class: "adhoc",
        reservedUsd: 0.5,
        reservedActualUsd: 0.25,
        expiresAt: new Date(now.getTime() + 60_000),
      });

      const report = await callEndpoint<{
        projects: { monthChargedUsd: number; chargedUsd: number }[];
        days: { day: string; actualUsd: number; chargedUsd: number }[];
        instance: {
          todayUsd: number;
          monthUsd: number;
          dailyLimitUsd: number | null;
        };
      }>(handler);
      const owned = await getProjectSpend(owner.id, project.cuid);

      expect(report.projects[0]).toMatchObject({
        chargedUsd: 2,
        monthChargedUsd: owned.monthSpentUsd,
      });
      expect(owned.monthSpentUsd).toBe(2.5);
      expect(report.days.at(-1)).toEqual({
        day,
        actualUsd: 1.5,
        chargedUsd: 2,
      });
      expect(report.days).toHaveLength(now.getUTCDate());
      expect(report.instance).toMatchObject({
        todayUsd: 1.75,
        monthUsd: 1.75,
        dailyLimitUsd: null,
      });
    });
  });
});
