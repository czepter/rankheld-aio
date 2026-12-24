import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  providerActualDaily,
  providerCostDaily,
  serpDayWithheld,
  spendReservations,
  spendSkips,
  user,
} from "#server/db/schema.postgres";
import { instanceSerpDepth } from "#server/infra/serp-depth";
import * as spendReservationRepo from "#server/repositories/spend-reservation.repo";
import * as spendSkipRepo from "#server/repositories/spend-skip.repo";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { createSkipCollector } from "#server/services/serp/enqueue-spend";
import {
  getTrackedKeywordHistoryResponse,
  listSpendLimitedDays,
} from "#server/services/serp/history";
import {
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

vi.mock("#server/emails/send", () => ({
  sendEmail: vi.fn(async () => undefined),
}));

const {
  getProjectMonthSummaries,
  getProjectSpend,
  setProjectSpendLimit,
  smallestTaskUsd,
} = await import("../project-spend");

const NOW = new Date("2026-12-10T12:00:00Z");
const ADMIN = "ps-admin";
/** No account here has a depth of its own: the instance depth. */
const SMALLEST = smallestTaskUsd(instanceSerpDepth());

async function admin() {
  await db
    .insert(user)
    .values({
      id: ADMIN,
      name: "Admin",
      email: "ps-admin@example.com",
      emailVerified: true,
      role: "admin",
    })
    .onConflictDoNothing();
}

describeIntegration("owner spend state", () => {
  it("clears at once when the limit is raised, whatever the skip rows say", async () => {
    await withCleanDb(async () => {
      await admin();
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      await setProjectSpendLimit(ADMIN, project.cuid, 5);
      await db.insert(providerCostDaily).values({
        day: "2026-12-10",
        projectId: project.id,
        provider: "dataforseo",
        feature: "rank_tracking",
        chargedUsd: 5,
        calls: 1,
      });
      await spendSkipRepo.recordSkips(
        [
          {
            projectId: project.id,
            feature: "rank_tracking",
            scope: "project_month",
            periodStart: "2026-12-01",
            units: 3,
          },
        ],
        NOW,
      );

      expect(await getProjectSpend(owner.id, project.cuid, NOW)).toMatchObject({
        state: "reached",
        scope: "project_month",
      });

      await setProjectSpendLimit(ADMIN, project.cuid, 50);

      // The skip row from earlier today is still there, the state is not.
      const after = await getProjectSpend(owner.id, project.cuid, NOW);
      expect(after.state).toBe("ok");
      expect(after.scope).toBeNull();
      expect(after.skips).toHaveLength(1);
    });
  });

  it("says reached as soon as the guard would skip the cheapest task, not only at the limit", async () => {
    await withCleanDb(async () => {
      await admin();
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      await setProjectSpendLimit(ADMIN, project.cuid, 5);
      const spend = async (usd: number) => {
        await db
          .delete(providerCostDaily)
          .where(eq(providerCostDaily.projectId, project.id));
        await db.insert(providerCostDaily).values({
          day: "2026-12-10",
          projectId: project.id,
          provider: "dataforseo",
          feature: "rank_tracking",
          chargedUsd: usd,
          calls: 1,
        });
        return getProjectSpend(owner.id, project.cuid, NOW);
      };

      // Room for exactly one more cheapest task: the guard still posts it.
      expect((await spend(5 - SMALLEST)).state).toBe("warning");
      // A little less room than that: everything is skipped, so say so.
      const blocked = await spend(5 - SMALLEST / 2);
      expect(blocked).toMatchObject({
        state: "reached",
        scope: "project_month",
      });
    });
  });

  it("says reached for an instance limit the cheapest task no longer fits under", async () => {
    await withCleanDb(async () => {
      await admin();
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      await updateInstanceSettings(ADMIN, {
        "spend.instanceDailyUsd": 1,
      } as never);
      await db.insert(providerActualDaily).values({
        day: "2026-12-10",
        scope: "system",
        provider: "dataforseo",
        feature: "rank_tracking",
        costUsd: 1 - SMALLEST / 2,
        calls: 1,
      });

      expect(await getProjectSpend(owner.id, project.cuid, NOW)).toMatchObject({
        state: "reached",
        scope: "instance_day",
      });
    });
  });

  it("drops an instance day limit with the day, without waiting for a new run", async () => {
    await withCleanDb(async () => {
      await admin();
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      await updateInstanceSettings(ADMIN, {
        "spend.instanceDailyUsd": 1,
      } as never);
      await db.insert(providerActualDaily).values({
        day: "2026-12-10",
        scope: "system",
        provider: "dataforseo",
        feature: "rank_tracking",
        costUsd: 1,
        calls: 1,
      });
      await spendSkipRepo.recordSkips(
        [
          {
            projectId: project.id,
            feature: "rank_tracking",
            scope: "instance_day",
            periodStart: "2026-12-10",
            units: 2,
          },
        ],
        NOW,
      );

      expect(await getProjectSpend(owner.id, project.cuid, NOW)).toMatchObject({
        state: "reached",
        scope: "instance_day",
        monthLimitUsd: null,
      });

      // Tomorrow the day is empty; yesterday's skip must not keep it "reached".
      const tomorrow = new Date("2026-12-11T01:00:00Z");
      const next = await getProjectSpend(owner.id, project.cuid, tomorrow);
      expect(next.state).toBe("ok");
    });
  });

  it("stores a daily-limit skip under its day and a monthly one under its month", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      const skips = createSkipCollector();
      skips.add(project.id, "instance_day", 1);
      skips.add(project.id, "instance_month", 2);
      await skips.flush(NOW);

      const rows = await db
        .select()
        .from(spendSkips)
        .where(eq(spendSkips.projectId, project.id));
      const byScope = Object.fromEntries(
        rows.map((row) => [row.scope, row.periodStart]),
      );
      expect(byScope).toEqual({
        instance_day: "2026-12-10",
        instance_month: "2026-12-01",
      });
    });
  });
});

describeIntegration("month summaries of several projects", () => {
  async function twoProjects() {
    await admin();
    const owner = await makeUser();
    const first = await makeProject({ userId: owner.id });
    const second = await makeProject({ userId: owner.id });
    return { owner, first, second };
  }

  const charge = (projectId: number, day: string, chargedUsd: number) =>
    db.insert(providerCostDaily).values({
      day,
      projectId,
      provider: "dataforseo",
      feature: "rank_tracking",
      chargedUsd,
      calls: 2,
    });

  it("reads all projects in one query: this month's charges and open reservations", async () => {
    await withCleanDb(async () => {
      const { first, second } = await twoProjects();
      await charge(first.id, "2026-12-02", 1.5);
      await charge(first.id, "2026-11-30", 40);
      await db.insert(spendReservations).values(
        [
          { reservedUsd: 0.25, expiresAt: new Date("2026-12-10T12:05:00Z") },
          { reservedUsd: 9, expiresAt: new Date("2026-12-10T11:55:00Z") },
        ].map((row) => ({
          ...row,
          projectId: first.id,
          feature: "rank_tracking",
          class: "adhoc" as const,
          reservedActualUsd: 0,
        })),
      );

      const perProject = vi.spyOn(
        spendReservationRepo,
        "readProjectMonthByFeature",
      );
      const together = vi.spyOn(spendReservationRepo, "readProjectMonthTotals");
      const months = await getProjectMonthSummaries([first.id, second.id], NOW);

      expect(together).toHaveBeenCalledTimes(1);
      expect(perProject).not.toHaveBeenCalled();
      expect(months.get(first.id)).toMatchObject({ spentUsd: 1.75, calls: 2 });
      expect(months.get(second.id)).toMatchObject({
        spentUsd: 0,
        calls: 0,
        reached: false,
      });
      vi.restoreAllMocks();
    });
  });

  it.each([
    ["spend.instanceDailyUsd", "instance_day", "2026-12-11"],
    ["spend.instanceMonthlyUsd", "instance_month", "2027-01-01"],
  ] as const)(
    "says reached under %s, like the project's own page",
    async (key, scope, endsOn) => {
      await withCleanDb(async () => {
        const { owner, first } = await twoProjects();
        await updateInstanceSettings(ADMIN, { [key]: 1 });
        await db.insert(providerActualDaily).values({
          day: "2026-12-10",
          provider: "dataforseo",
          feature: "rank_tracking",
          scope: "system",
          costUsd: 1,
          calls: 1,
        });

        const months = await getProjectMonthSummaries([first.id], NOW);
        const page = await getProjectSpend(owner.id, first.cuid, NOW);

        expect(months.get(first.id)).toMatchObject({
          reached: true,
          reachedScope: scope,
          endsOn,
        });
        expect(page).toMatchObject({
          state: "reached",
          scope,
          limitEndsOn: endsOn,
        });
      });
    },
  );
});

describeIntegration("spend-limited days of a keyword", () => {
  it("lists the withheld days without the rank of that day", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({
        userId: owner.id,
        rootUrl: "https://a.de/",
      });
      const unit = await makeSerpKeyword({
        keyword: "hochzeit",
        normalizedKeyword: "hochzeit",
      });
      const tracked = await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: unit.id,
        keyword: "hochzeit",
        normalizedKeyword: "hochzeit",
      });
      const row = (rank: number) => [
        { rank, url: "https://a.de/x", domain: "a.de", title: "A" },
      ];
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date: "2026-12-08",
        items: row(3),
      });
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date: "2026-12-09",
        items: row(9),
      });
      await db.insert(serpDayWithheld).values({
        projectId: project.id,
        serpKeywordId: unit.id,
        date: "2026-12-09",
      });

      expect(
        await listSpendLimitedDays(
          project.id,
          tracked.cuid,
          "2026-12-01",
          "2026-12-10",
        ),
      ).toEqual(["2026-12-09"]);
      expect(
        await listSpendLimitedDays(
          project.id,
          tracked.cuid,
          "2026-12-10",
          "2026-12-10",
        ),
      ).toEqual([]);

      const response = await getTrackedKeywordHistoryResponse(
        project.id,
        "a.de",
        tracked.cuid,
        "2026-12-01",
        "2026-12-10",
      );
      expect(response?.spendLimitedDays).toEqual(["2026-12-09"]);
      // The withheld day carries no point, so its rank cannot leak.
      expect(JSON.stringify(response?.history)).not.toContain("2026-12-09");
    });
  });
});
