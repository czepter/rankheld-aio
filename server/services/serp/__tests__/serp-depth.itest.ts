/**
 * SERP depth per account (RANKH-106): how deep a shared unit is measured, what
 * each account pays, and how far down each one sees.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  accountSpendDaily,
  providerCharges,
  providerCostEntries,
  serpMeasurements,
  serpRankings,
  serpTaskLog,
  user,
} from "#server/db/schema.postgres";
import * as quotaRepo from "#server/repositories/account-quota.repo";
import * as serpMeasurementRepo from "#server/repositories/serp-measurement.repo";
import * as serpOwnPositionRepo from "#server/repositories/serp-own-position.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { loadAlertCandidates } from "#server/services/notifications/alert-candidates";
import { detectProjectAlerts } from "#server/services/notifications/alert-rules";
import { ProviderError } from "#server/services/provider/errors";
import {
  getAccountStanding,
  setAccountSpendLimit,
} from "#server/services/spend/account-spend";
import {
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { queues } from "#server/workers/queues";
import { serpTaskUsd } from "~~/shared/utils/serp-cost-estimate";
import { INVITATION_SERP_DEPTH } from "~~/shared/utils/serp-depth";
import { keywordView, rankBucketRows } from "~/utils/serp-section";
import de from "../../../../i18n/locales/de";

const enqueueMock = vi.hoisted(() => vi.fn());
vi.mock("#server/workers/lib/serp/dataforseo", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("#server/workers/lib/serp/dataforseo")
  >()),
  DataForSeoSerpProvider: vi.fn(function () {
    return { enqueue: enqueueMock };
  }),
}));
vi.mock("#server/emails/send", () => ({
  sendEmail: vi.fn(async () => undefined),
}));

vi.setConfig({ testTimeout: 120_000 });

const { enqueueSerpTasks } = await import("../enqueue");
const { createTrackedKeywords } = await import("../keyword-units");
const { listTrackedKeywordDtos } = await import("../list");
const { getTrackedKeywordHistory } = await import("../history");
const { getTrackedKeywordDetail } = await import("../detail");
const { getProjectSerpLatestDayBreakdown, getProjectSerpTrend } =
  await import("../trend");
const { estimateAddKeywords } = await import("../cost-estimate");
const { ownPositionRows } = await import("../own-positions");
const { loadRankStates } =
  await import("#server/services/recommendations/rank-states");
const { evaluateRules } =
  await import("#server/services/recommendations/rules");

const noPages = {
  count: 0,
  clicks: 0,
  clientErrors: 0,
  serverErrors: 0,
  exampleUrl: null,
  exampleClicks: null,
};

const price = (depth: number) => serpTaskUsd({ depth, hasOperator: false });
const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

let taskCounter = 0;
beforeEach(() => {
  taskCounter = 0;
  enqueueMock.mockReset();
  enqueueMock.mockImplementation(async (inputs: unknown[]) =>
    inputs.map(() => ({
      providerTaskId: `depth-task-${(taskCounter += 1)}`,
      costUsd: 0.0006,
    })),
  );
});
afterAll(async () => {
  await queues.serpEnqueue.close();
});

/** The depth of each input the provider was asked for, over all calls. */
const postedDepths = () =>
  enqueueMock.mock.calls.flatMap((call) =>
    (call[0] as { depth: number }[]).map((input) => input.depth),
  );

async function setDepth(userId: string, depth: number) {
  await quotaRepo.upsertSerpDepth(userId, depth, userId);
}

/** An account of `depth` with one project on `domain`. */
async function account(depth: number | null, domain = "own.de") {
  const owner = await makeUser();
  if (depth !== null) await setDepth(owner.id, depth);
  const project = await makeProject({
    userId: owner.id,
    rootUrl: `https://${domain}/`,
  });
  return { owner, project };
}

async function unitFor(projectIds: number[], keyword = "tiefe messen") {
  const unit = await makeSerpKeyword({
    keyword,
    normalizedKeyword: keyword,
    fetchFrequency: "high",
  });
  const rows = [];
  for (const projectId of projectIds) {
    rows.push(
      await makeTrackedKeyword({
        projectId,
        serpKeywordId: unit.id,
        keyword,
        normalizedKeyword: keyword,
        fetchFrequency: "high",
        activatedAt: new Date(Date.now() - 30 * 86_400_000),
      }),
    );
  }
  return { unit, rows };
}

/** `count` organic results; own.de stands on the ranks in `ownRanks`. */
const serp = (count: number, ownRanks: number[] = []) =>
  Array.from({ length: count }, (_, index) => {
    const rank = index + 1;
    const domain = ownRanks.includes(rank) ? "own.de" : `other${rank}.de`;
    return {
      rank,
      url: `https://${domain}/seite-${rank}`,
      domain,
      title: `Seite ${rank}`,
    };
  });

/** A stored, settled day: ranking and its measurement at `depth`. */
async function storedDay(
  serpKeywordId: number,
  date: string,
  depth: number,
  items: ReturnType<typeof serp>,
) {
  await makeSerpRanking({
    serpKeywordId,
    date,
    items,
    fetchedAt: new Date(Date.now() - 12 * 3_600_000),
  });
  await db.insert(serpMeasurements).values({
    serpKeywordId,
    date,
    status: "ok",
    depthRequested: depth,
    depthFetched: depth,
    pagesRequested: depth / 10,
    pagesOk: depth / 10,
    failedPages: [],
    provider: "dataforseo",
    startedAt: new Date(),
    finishedAt: new Date(),
  });
}

async function chargedTo(projectId: number) {
  const rows = await db
    .select()
    .from(providerCharges)
    .where(eq(providerCharges.projectId, projectId));
  return rows.map((row) => row.chargedUsd);
}

async function dailySpendOf(userId: string) {
  const rows = await db
    .select()
    .from(accountSpendDaily)
    .where(eq(accountSpendDaily.userId, userId));
  return rows.reduce((sum, row) => sum + row.chargedUsd, 0);
}

async function ensureAdmin() {
  await db
    .insert(user)
    .values({
      id: "depth-admin",
      name: "Admin",
      email: "depth-admin@example.com",
      emailVerified: true,
      role: "admin",
    })
    .onConflictDoNothing();
  return "depth-admin";
}

describeIntegration("SERP depth per account: measuring and charging", () => {
  it("posts a shared unit once at the largest depth and charges each account its own", async () => {
    await withCleanDb(async () => {
      const a = await account(30, "a.de");
      const b = await account(50, "b.de");
      const { unit } = await unitFor([a.project.id, b.project.id]);

      const result = await enqueueSerpTasks([unit.id]);

      expect(result).toMatchObject({ enqueued: 1 });
      expect(enqueueMock).toHaveBeenCalledTimes(1);
      expect(postedDepths()).toEqual([50]);
      for (const [side, depth] of [
        [a, 30],
        [b, 50],
      ] as const) {
        const charges = await chargedTo(side.project.id);
        expect(charges).toHaveLength(1);
        expect(charges[0]).toBeCloseTo(price(depth), 8);
        expect(await dailySpendOf(side.owner.id)).toBeCloseTo(price(depth), 8);
      }
    });
  });

  it("posts at the depth of the accounts that pay: one over its cap does not deepen the task", async () => {
    await withCleanDb(async () => {
      const a = await account(30, "a.de");
      const b = await account(50, "b.de");
      await setAccountSpendLimit(await ensureAdmin(), b.owner.id, 0);
      const { unit } = await unitFor([a.project.id, b.project.id]);

      await enqueueSerpTasks([unit.id]);

      expect(postedDepths()).toEqual([30]);
      expect(await chargedTo(a.project.id)).toEqual([
        expect.closeTo(price(30), 8),
      ]);
      expect(await chargedTo(b.project.id)).toEqual([]);
      expect(await dailySpendOf(b.owner.id)).toBe(0);
    });
  });

  it("books a batch without an answer at the posted depth, charges per account", async () => {
    await withCleanDb(async () => {
      const a = await account(30, "a.de");
      const b = await account(50, "b.de");
      const { unit } = await unitFor([a.project.id, b.project.id]);
      enqueueMock.mockRejectedValueOnce(
        new ProviderError("provider_timeout", "timeout", null, true),
      );

      const result = await enqueueSerpTasks([unit.id]);

      expect(result).toMatchObject({ unconfirmed: 1 });
      const [entry] = await db.select().from(providerCostEntries);
      expect(entry!.costUsd).toBeCloseTo(price(50), 8);
      expect(await chargedTo(a.project.id)).toEqual([
        expect.closeTo(price(30), 8),
      ]);
      expect(await chargedTo(b.project.id)).toEqual([
        expect.closeTo(price(50), 8),
      ]);
    });
  });

  it("forecasts each account's planned month at its own depth", async () => {
    await withCleanDb(async () => {
      const a = await account(30, "a.de");
      const b = await account(50, "b.de");
      const admin = await ensureAdmin();
      await setAccountSpendLimit(admin, a.owner.id, 10);
      await setAccountSpendLimit(admin, b.owner.id, 10);
      await unitFor([a.project.id, b.project.id]);

      for (const [side, depth] of [
        [a, 30],
        [b, 50],
      ] as const) {
        const standing = await getAccountStanding(side.owner.id);
        expect(standing!.monthPlanUsd).toBeCloseTo(30.4375 * price(depth), 6);
        const estimate = await estimateAddKeywords(
          {
            id: side.project.id,
            userId: side.owner.id,
            defaultSerpLocationCode: null,
            defaultSerpLanguageCode: null,
          },
          { keywords: ["neu"], fetchFrequency: "high" },
        );
        expect(estimate.depth).toBe(depth);
        expect(estimate.monthly.typicalUsd).toBeCloseTo(
          30.4375 * price(depth),
          6,
        );
      }
    });
  });

  it("fits 100 daily keywords at the invitation depth and refuses the 101st", async () => {
    await withCleanDb(async () => {
      const keywords = Array.from({ length: 100 }, (_, i) => `taeglich ${i}`);
      const invited = async (depth: number) => {
        const owner = await makeUser();
        await quotaRepo.insertForNewAccount({
          userId: owner.id,
          weeklyMeasurements: 700,
          monthlySpendUsd: 10,
          serpDepth: depth,
          updatedBy: null,
        });
        const project = await makeProject({ userId: owner.id });
        return { owner, project };
      };
      const { owner, project } = await invited(INVITATION_SERP_DEPTH);

      const created = await createTrackedKeywords(project.id, keywords, {
        fetchFrequency: "high",
      });

      expect(created.created).toBe(100);
      const standing = await getAccountStanding(owner.id);
      expect(standing!.monthPlanUsd).toBeCloseTo(100 * 30.4375 * price(30), 4);
      expect(standing!.monthPlanUsd).toBeLessThan(10);
      await expect(
        createTrackedKeywords(project.id, ["eins zu viel"], {
          fetchFrequency: "high",
        }),
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(await trackedKeywordRepo.listByProject(project.id)).toHaveLength(
        100,
      );

      // The same 100 at depth 100 do not fit the same spend cap.
      const deep = await invited(100);
      await expect(
        createTrackedKeywords(deep.project.id, keywords, {
          fetchFrequency: "high",
        }),
      ).rejects.toMatchObject({
        data: { code: "planned_rankings_over_limit" },
      });
    });
  });
});

describeIntegration("SERP depth per account: what a project sees", () => {
  it.each([
    ["computed from the items", false],
    ["read from the stored own positions", true],
  ])(
    "cuts a result at rank 40 to the viewer's depth (%s)",
    async (_, stored) => {
      await withCleanDb(async () => {
        const a = await account(30);
        const b = await account(50);
        const { unit, rows } = await unitFor([a.project.id, b.project.id]);
        const items = serp(50, [40]);
        await storedDay(unit.id, day(-1), 50, items);
        if (stored) {
          await serpOwnPositionRepo.upsertMany(
            ownPositionRows({ serpKeywordId: unit.id, date: day(-1), items }, [
              "own.de",
            ]),
          );
        }

        for (const [index, side] of [a, b].entries()) {
          const expected = index === 0 ? null : 40;
          const projectId = side.project.id;

          const [dto] = await listTrackedKeywordDtos(projectId, "own.de");
          expect(dto!.position).toBe(expected);
          expect(dto!.rankingUrl).toBe(
            expected === null ? null : "https://own.de/seite-40",
          );

          const history = await getTrackedKeywordHistory(
            projectId,
            "own.de",
            rows[index]!.cuid,
            day(-1),
            day(-1),
          );
          expect(history!.map((point) => point.exactRank)).toEqual([expected]);

          const detail = await getTrackedKeywordDetail(
            projectId,
            "own.de",
            rows[index]!.cuid,
            { startDate: day(-7), endDate: day(0), compare: "previous" },
          );
          expect(detail).toMatchObject({
            position: expected,
            bestPosition: expected,
          });

          const breakdown = await getProjectSerpLatestDayBreakdown(
            projectId,
            "own.de",
            day(-7),
            day(-1),
          );
          expect(breakdown.rankBuckets.top21to50).toBe(expected ? 1 : 0);
          expect(breakdown.rankBuckets.unranked).toBe(expected ? 0 : 1);

          const trend = await getProjectSerpTrend(
            projectId,
            "own.de",
            day(-1),
            day(-1),
          );
          expect(trend[0]!.avgPosition).toBe(expected);

          const [state] = await trackedKeywordRepo.listRankStates(
            projectId,
            "own.de",
          );
          expect(state!.rank).toBe(expected);

          const [row] = await serpRankingRepo.listBySerpKeywordIdInRange(
            unit.id,
            day(-1),
            day(-1),
            projectId,
          );
          expect((row!.items as unknown[]).length).toBe(index === 0 ? 30 : 50);
          const [measurement] = await serpMeasurementRepo.listByUnitsInRange(
            [unit.id],
            day(-1),
            day(-1),
            projectId,
          );
          expect(measurement!.depthFetched).toBe(index === 0 ? 30 : 50);
        }

        // Admin and system reads see what is stored.
        const [raw] = await serpRankingRepo.listBySerpKeywordIdInRange(
          unit.id,
          day(-1),
          day(-1),
        );
        expect((raw!.items as unknown[]).length).toBe(50);
      });
    },
  );

  it("RANKH-134: an old 45 measured at 50 is past today's depth of 30 in every label", async () => {
    await withCleanDb(async () => {
      const a = await account(50);
      const { unit } = await unitFor([a.project.id]);
      await storedDay(unit.id, day(-2), 50, serp(50, [5]));
      await storedDay(unit.id, day(-1), 50, serp(50, [45]));
      await setDepth(a.owner.id, 30);
      const projectId = a.project.id;

      // The keyword list: no position, so not in the step "11–30".
      const [dto] = await listTrackedKeywordDtos(projectId, "own.de");
      expect(dto!.position).toBeNull();
      expect(keywordView("top100", 30)!.matches(dto!)).toBe(false);

      // The day's positions: in the row that names the depth, not lost.
      const breakdown = await getProjectSerpLatestDayBreakdown(
        projectId,
        "own.de",
        day(-7),
        day(-1),
      );
      const t = (key: string, named: Record<string, string | number> = {}) =>
        (
          key
            .split(".")
            .reduce<unknown>(
              (node, part) => (node as Record<string, unknown>)?.[part],
              de,
            ) as string
        ).replace(/\{(\w+)\}/g, (_, name: string) => String(named[name]));
      const rows = rankBucketRows(t, breakdown.rankBuckets, 30);
      expect(rows.at(-1)).toMatchObject({
        label: "nicht in den Top 30 oder an dem Tag nicht gemessen",
        count: 1,
      });
      expect(rows.map((row) => row.label)).not.toContain("51 – 100");
      expect(rows.reduce((sum, row) => sum + row.count, 0)).toBe(1);

      // The distribution's step past 10 does not count it.
      const [point] = await getProjectSerpTrend(
        projectId,
        "own.de",
        day(-1),
        day(-1),
      );
      expect(point!.rankingCount).toBe(0);

      // The recommendation names the depth the list was checked to.
      const states = await loadRankStates(projectId, "own.de", new Date());
      expect(states[0]).toMatchObject({
        rank: null,
        previousRank: 5,
        rankKnown: true,
        checkedDepth: 30,
      });
      const rule = evaluateRules({
        hasClicks: false,
        httpErrors: noPages,
        noindexWithTraffic: noPages,
        canonicalElsewhere: noPages,
        rankStates: states,
        measurementDepth: 30,
        auditCritical: null,
        notInSitemap: { count: 0, exampleUrl: null },
        queriesWithoutTarget: { count: 0, example: null },
        untrackedTopQueries: [],
      }).fix.find((entry) => entry.key === "fix-left-top-10");
      expect(rule!.params).toMatchObject({ from: 5, to: "30+" });
    });
  });

  it("cuts the own URLs of a stored position to the depth", async () => {
    await withCleanDb(async () => {
      const a = await account(30);
      const b = await account(50);
      const { unit } = await unitFor([a.project.id, b.project.id]);
      const items = serp(50, [5, 40]);
      await storedDay(unit.id, day(-1), 50, items);
      await serpOwnPositionRepo.upsertMany(
        ownPositionRows({ serpKeywordId: unit.id, date: day(-1), items }, [
          "own.de",
        ]),
      );

      const [shallow] = await listTrackedKeywordDtos(a.project.id, "own.de");
      const [deep] = await listTrackedKeywordDtos(b.project.id, "own.de");

      expect(shallow).toMatchObject({
        position: 5,
        cannibalizationUrls: [],
      });
      expect(deep!.cannibalizationUrls).toHaveLength(2);
    });
  });

  it("does not call a day partial for a page that failed below the depth", async () => {
    await withCleanDb(async () => {
      const a = await account(30);
      const { unit } = await unitFor([a.project.id]);
      await storedDay(unit.id, day(-1), 50, serp(40));
      await db.update(serpMeasurements).set({
        status: "partial",
        depthFetched: 40,
        pagesOk: 4,
        failedPages: [5],
      });

      const [seen] = await serpMeasurementRepo.listByUnitsInRange(
        [unit.id],
        day(-1),
        day(-1),
        a.project.id,
      );

      expect(seen).toMatchObject({
        status: "ok",
        depthRequested: 30,
        depthFetched: 30,
        failedPages: [],
      });
    });
  });

  it("a switch from 50 to 30 posts at 30, deletes nothing and shows no ranking loss", async () => {
    await withCleanDb(async () => {
      const a = await account(50);
      const { unit, rows } = await unitFor([a.project.id]);
      await storedDay(unit.id, day(-1), 50, serp(50, [40]));
      await trackedKeywordRepo.advanceAlertEvaluatedThrough([
        { id: rows[0]!.id, date: day(-1) },
      ]);
      const [before] = await listTrackedKeywordDtos(a.project.id, "own.de");
      expect(before!.position).toBe(40);

      await setDepth(a.owner.id, 30);
      await enqueueSerpTasks([unit.id]);

      expect(postedDepths()).toEqual([30]);
      expect(await db.select().from(serpMeasurements)).toHaveLength(1);
      const stored = await db.select().from(serpRankings);
      expect((stored[0]!.items as unknown[]).length).toBe(50);

      // Today's result arrives, 30 deep and without the own domain.
      await storedDay(unit.id, day(0), 30, serp(30));
      await db
        .update(serpTaskLog)
        .set({ retrievedAt: new Date() })
        .where(and(eq(serpTaskLog.serpKeywordId, unit.id)));

      const alertsNow = async () => {
        const candidates = await loadAlertCandidates(
          a.project.id,
          "own.de",
          new Date(Date.now() + 6 * 3_600_000),
        );
        expect(candidates.map((entry) => entry.decision.kind)).toEqual([
          "evaluate",
        ]);
        return detectProjectAlerts(
          candidates.map((entry) => ({
            keyword: entry.dto,
            measuredOn: day(0),
            history: entry.history,
          })),
        );
      };

      const [dto] = await listTrackedKeywordDtos(a.project.id, "own.de");
      expect(dto).toMatchObject({
        position: null,
        previousPosition: null,
        change: null,
      });
      expect(await alertsNow()).toEqual([]);

      // With the old depth the same rows would read as a move from 40 to
      // nowhere: the cut is what keeps it quiet.
      await setDepth(a.owner.id, 50);
      const [uncut] = await listTrackedKeywordDtos(a.project.id, "own.de");
      expect(uncut!.previousPosition).toBe(40);
    });
  });
});
