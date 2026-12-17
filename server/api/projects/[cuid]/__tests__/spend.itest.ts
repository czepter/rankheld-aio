import { beforeAll, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  providerActualDaily,
  providerCostDaily,
  spendReservations,
} from "#server/db/schema.postgres";
import * as projectSpendLimitRepo from "#server/repositories/project-spend-limit.repo";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import type { ProjectSpend } from "#server/services/spend/project-spend";
import type { ProjectSpendHistory } from "~~/shared/types/spend";
import {
  callEndpoint,
  installNitroGlobals,
  mockSession,
} from "#server/test/endpoint";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

const DECEMBER = new Date("2026-12-10T12:00:00Z");

async function booked(
  projectId: number,
  feature: string,
  chargedUsd: number,
  calls: number,
  day = "2026-12-05",
) {
  await db.insert(providerCostDaily).values({
    day,
    projectId,
    provider: "dataforseo",
    feature,
    chargedUsd,
    calls,
  });
}

async function reserved(
  projectId: number | null,
  feature: string,
  usd: number,
  overrides: { state?: "open" | "released"; expiresAt?: Date } = {},
) {
  await db.insert(spendReservations).values({
    projectId,
    userId: null,
    feature,
    class: "adhoc",
    reservedUsd: usd,
    reservedActualUsd: usd,
    state: overrides.state ?? "open",
    expiresAt: overrides.expiresAt ?? new Date("2027-12-31T00:00:00Z"),
  });
}

async function setup(cuid: string) {
  const owner = await makeUser({ id: `${cuid}-owner` });
  const project = await makeProject({ userId: owner.id, cuid });
  return { owner, project };
}

describeIntegration("GET /api/projects/[cuid]/spend", () => {
  let get: typeof import("#server/api/projects/[cuid]/spend.get").default;

  beforeAll(async () => {
    get = (await import("#server/api/projects/[cuid]/spend.get")).default;
  });

  const read = async (userId: string, cuid: string, now = DECEMBER) => {
    vi.useFakeTimers({ now, toFake: ["Date"] });
    try {
      await mockSession(userId);
      return await callEndpoint<ProjectSpend>(get, { params: { cuid } });
    } finally {
      vi.useRealTimers();
    }
  };

  it("lists the month per feature, highest amount first, adding up to the total with open reservations", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup("sp-sum");
      await booked(project.id, "search_volume", 0.3, 8);
      await booked(project.id, "rank_tracking", 1.1, 40, "2026-12-01");
      await booked(project.id, "rank_tracking", 1.2, 45);
      await booked(project.id, "keyword_research", 0.42, 15);
      await reserved(project.id, "rank_tracking", 0.1);
      await reserved(project.id, "backlinks", 0.05);
      // Neither counts: given back, or too old.
      await reserved(project.id, "backlinks", 7, { state: "released" });
      await reserved(project.id, "backlinks", 7, {
        expiresAt: new Date("2026-12-10T11:00:00Z"),
      });

      const answer = await read(owner.id, "sp-sum");

      expect(answer.features).toEqual([
        { feature: "rank_tracking", calls: 85, amountUsd: 2.4 },
        { feature: "keyword_research", calls: 15, amountUsd: 0.42 },
        { feature: "search_volume", calls: 8, amountUsd: 0.3 },
        { feature: "backlinks", calls: 0, amountUsd: 0.05 },
      ]);
      expect(answer.monthSpentUsd).toBe(3.17);
      expect(
        answer.features.reduce((sum, row) => sum + row.amountUsd!, 0),
      ).toBeCloseTo(answer.monthSpentUsd!, 8);
      expect(answer.month).toBe("2026-12");
      expect(answer.limitEndsOn).toBeNull();
    });
  });

  it("never carries another project's costs, not even of the same owner", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup("sp-mine");
      const sibling = await makeProject({
        userId: owner.id,
        cuid: "sp-sibling",
      });
      const other = await setup("sp-other");
      await booked(project.id, "rank_tracking", 0.5, 2);
      await booked(sibling.id, "rank_tracking", 9, 90);
      await booked(other.project.id, "backlinks", 9, 90);
      await reserved(sibling.id, "paa_live", 9);
      // The instance's own reservation belongs to no project.
      await reserved(null, "search_volume", 9);

      const answer = await read(owner.id, "sp-mine");

      expect(answer.features).toEqual([
        { feature: "rank_tracking", calls: 2, amountUsd: 0.5 },
      ]);
      expect(answer.monthSpentUsd).toBe(0.5);
    });
  });

  it("answers 404 for a project of somebody else", async () => {
    await withCleanDb(async () => {
      const { project } = await setup("sp-foreign");
      await booked(project.id, "rank_tracking", 0.5, 2);
      const stranger = await makeUser({ id: "sp-stranger" });

      await expect(read(stranger.id, "sp-foreign")).rejects.toMatchObject({
        statusCode: 404,
      });
    });
  });

  it("gives calls but no amount when owners may not see amounts, ordered by calls", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup("sp-hidden");
      await updateInstanceSettings(owner.id, {
        "spend.ownersSeeAmounts": false,
      } as never);
      // The expensive feature has the fewer calls: the order must not tell.
      await booked(project.id, "backlinks", 4, 1);
      await booked(project.id, "rank_tracking", 1, 30);
      await reserved(project.id, "paa_live", 2);

      const answer = await read(owner.id, "sp-hidden");

      expect(answer.monthSpentUsd).toBeNull();
      expect(answer.monthLimitUsd).toBeNull();
      // The share is a setting, not an amount: it stays visible.
      expect(answer.adhocCeilingPercent).toBe(90);
      expect(answer.features).toEqual([
        { feature: "rank_tracking", calls: 30, amountUsd: null },
        { feature: "backlinks", calls: 1, amountUsd: null },
        { feature: "paa_live", calls: 0, amountUsd: null },
      ]);
    });
  });

  it("cuts the month at midnight UTC and ends a reached limit with the next one", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup("sp-month");
      await projectSpendLimitRepo.upsert(project.id, 5, owner.id);
      await booked(project.id, "rank_tracking", 5, 20, "2026-12-31");
      await booked(project.id, "search_volume", 1, 3, "2027-01-01");

      const before = await read(
        owner.id,
        "sp-month",
        new Date("2026-12-31T23:59:59Z"),
      );
      expect(before).toMatchObject({
        month: "2026-12",
        state: "reached",
        scope: "project_month",
        monthSpentUsd: 5,
        limitEndsOn: "2027-01-01",
        features: [{ feature: "rank_tracking", calls: 20, amountUsd: 5 }],
      });

      const after = await read(
        owner.id,
        "sp-month",
        new Date("2027-01-01T00:00:00Z"),
      );
      expect(after).toMatchObject({
        month: "2027-01",
        state: "ok",
        monthSpentUsd: 1,
        limitEndsOn: null,
        features: [{ feature: "search_volume", calls: 3, amountUsd: 1 }],
      });
    });
  });

  it("ends a daily instance limit the next UTC day, without instance amounts", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup("sp-day");
      await updateInstanceSettings(owner.id, {
        "spend.instanceDailyUsd": 123,
      } as never);
      await db.insert(providerActualDaily).values({
        day: "2026-12-10",
        scope: "system",
        provider: "dataforseo",
        feature: "rank_tracking",
        costUsd: 123,
        calls: 1,
      });
      await booked(project.id, "rank_tracking", 0.5, 2);

      const answer = await read(owner.id, "sp-day");

      expect(answer).toMatchObject({
        state: "reached",
        scope: "instance_day",
        limitEndsOn: "2026-12-11",
        monthLimitUsd: null,
        monthSpentUsd: 0.5,
      });
      expect(JSON.stringify(answer)).not.toContain("123");
    });
  });

  it("waits for the month when a monthly limit blocks next to the daily one", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup("sp-both");
      await projectSpendLimitRepo.upsert(project.id, 5, owner.id);
      await updateInstanceSettings(owner.id, {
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
      await booked(project.id, "rank_tracking", 5, 20);

      expect(await read(owner.id, "sp-both")).toMatchObject({
        scope: "project_month",
        limitEndsOn: "2027-01-01",
      });
    });
  });

  it("names no end date for a limit of zero", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup("sp-zero");
      await projectSpendLimitRepo.upsert(project.id, 0, owner.id);

      expect(await read(owner.id, "sp-zero")).toMatchObject({
        state: "reached",
        limitEndsOn: null,
        features: [],
      });
    });
  });
});

describeIntegration("GET /api/projects/[cuid]/spend-history", () => {
  let get: typeof import("#server/api/projects/[cuid]/spend-history.get").default;

  beforeAll(async () => {
    get = (await import("#server/api/projects/[cuid]/spend-history.get"))
      .default;
  });

  const read = async (
    userId: string,
    cuid: string,
    period?: string,
    now = DECEMBER,
  ) => {
    vi.useFakeTimers({ now, toFake: ["Date"] });
    try {
      await mockSession(userId);
      return await callEndpoint<ProjectSpendHistory>(get, {
        params: { cuid },
        query: period ? { period } : undefined,
      });
    } finally {
      vi.useRealTimers();
    }
  };

  it("gives the days of the month in units, the split by feature and the month before", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup("sh-month");
      await booked(project.id, "rank_tracking", 0.3, 10, "2026-12-02");
      await booked(project.id, "rank_tracking", 0.2, 5, "2026-12-09");
      await booked(project.id, "backlinks", 0.5, 1, "2026-12-09");
      await booked(project.id, "rank_tracking", 0.4, 40, "2026-11-08");
      await booked(project.id, "rank_tracking", 0.4, 7, "2026-11-25");

      const answer = await read(owner.id, "sh-month");

      expect(answer.period).toBe("month");
      expect(answer.since).toBe("2026-12-01");
      expect(answer.until).toBe("2026-12-10");
      expect(answer.days).toHaveLength(10);
      expect(answer.days.find((day) => day.day === "2026-12-09")).toEqual({
        day: "2026-12-09",
        calls: 6,
        byFeature: { rank_tracking: 5, backlinks: 1 },
      });
      expect(answer.calls).toBe(16);
      /* The 25th of November is after the 10th: not part of the same span. */
      expect(answer.features).toEqual([
        { feature: "rank_tracking", calls: 15, previousCalls: 40 },
        { feature: "backlinks", calls: 1, previousCalls: 0 },
      ]);
      expect(answer.previousDays).toHaveLength(30);
      /* Seven full days (3rd to 9th) hold the 6 units of the 9th. */
      expect(answer.forecast).toBe(Math.round(16 + (6 / 7) * 21));
      expect(answer.recordedSince).toBe("2026-11-08");
      expect(JSON.stringify(answer)).not.toMatch(/"(usd|\w*Usd|amount\w*)":/);
    });
  });

  it("looks 90 days back and never carries another project's costs", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup("sh-quarter");
      const sibling = await makeProject({
        userId: owner.id,
        cuid: "sh-sibling",
      });
      await booked(project.id, "rank_tracking", 0.1, 3, "2026-09-20");
      await booked(sibling.id, "rank_tracking", 9, 90, "2026-09-20");

      const answer = await read(owner.id, "sh-quarter", "90d");

      expect(answer.since).toBe("2026-09-12");
      expect(answer.days).toHaveLength(90);
      expect(answer.calls).toBe(3);
      expect(answer.forecast).toBeNull();
    });
  });

  it("adds up per calendar month from the first booking", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup("sh-months");
      await booked(project.id, "rank_tracking", 0.1, 3, "2026-09-03");
      await booked(project.id, "backlinks", 0.1, 2, "2026-09-20");
      await booked(project.id, "rank_tracking", 0.1, 8, "2026-12-01");

      const answer = await read(owner.id, "sh-months", "months");

      expect(answer.days).toEqual([]);
      expect(answer.since).toBe("2026-09-01");
      expect(answer.months.map((m) => [m.month, m.calls])).toEqual([
        ["2026-09", 5],
        ["2026-10", 0],
        ["2026-11", 0],
        ["2026-12", 8],
      ]);
      expect(answer.recordedSince).toBe("2026-09-03");
    });
  });

  it("answers the same whether or not owners may see amounts", async () => {
    await withCleanDb(async () => {
      const { owner, project } = await setup("sh-hidden");
      await booked(project.id, "rank_tracking", 1, 30);
      const shown = await read(owner.id, "sh-hidden");

      await updateInstanceSettings(owner.id, {
        "spend.ownersSeeAmounts": false,
      } as never);
      const hidden = await read(owner.id, "sh-hidden");

      expect(hidden).toEqual(shown);
    });
  });

  it("refuses an unknown period and a project of somebody else", async () => {
    await withCleanDb(async () => {
      const { owner } = await setup("sh-foreign");
      const stranger = await makeUser({ id: "sh-stranger" });

      await expect(read(owner.id, "sh-foreign", "today")).rejects.toMatchObject(
        { statusCode: 400 },
      );
      await expect(read(stranger.id, "sh-foreign")).rejects.toMatchObject({
        statusCode: 404,
      });
    });
  });
});
