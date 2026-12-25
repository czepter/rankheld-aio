/**
 * RANKH-148 end to end: keywords that leave or enter a complete list of 30
 * are winners and losers everywhere, from the same stored days. The SERP
 * overview's list and "Bewegte Keywords", the shared overview, the project
 * dashboard and the weekly mail all read the scenario of
 * shared/utils/__fixtures__/rank-movement-scenario.ts.
 */
import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import { serpMeasurements } from "#server/db/schema.postgres";
import * as quotaRepo from "#server/repositories/account-quota.repo";
import {
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import {
  SCENARIO_DEPTH,
  SCENARIO_EXPECTED,
  SCENARIO_KEYWORDS,
} from "~~/shared/utils/__fixtures__/rank-movement-scenario";

vi.mock("#server/emails/send", () => ({
  sendEmail: vi.fn(async () => undefined),
}));

const { listTrackedKeywordDtos } = await import("../list");
const { summarizeRankings } = await import("../trend");
const { buildOverviewView } = await import("../../share/overview-view");
const { getProjectMovers } = await import("../../performance/movers");
const { loadSummaryWeeks } =
  await import("../../notifications/ranking-summary");
const { summarizeWeek } = await import("../../notifications/summary-rules");
const { rankingSummary } =
  await import("#server/emails/templates/rankingSummary");

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const BEFORE = day(-2);
const AFTER = day(-1);

/** A complete list of 30 organic results; own.de on `ownRank` when given. */
const serp = (ownRank: number | null) =>
  Array.from({ length: SCENARIO_DEPTH }, (_, index) => {
    const rank = index + 1;
    const domain = rank === ownRank ? "own.de" : `other${rank}.de`;
    return { rank, url: `https://${domain}/`, domain, title: `Seite ${rank}` };
  });

async function storedDay(
  serpKeywordId: number,
  date: string,
  ownRank: number | null,
) {
  await makeSerpRanking({
    serpKeywordId,
    date,
    items: serp(ownRank),
    fetchedAt: new Date(`${date}T06:00:00Z`),
  });
  await db.insert(serpMeasurements).values({
    serpKeywordId,
    date,
    status: "ok",
    depthRequested: SCENARIO_DEPTH,
    depthFetched: SCENARIO_DEPTH,
    pagesRequested: SCENARIO_DEPTH / 10,
    pagesOk: SCENARIO_DEPTH / 10,
    failedPages: [],
    provider: "dataforseo",
    startedAt: new Date(),
    finishedAt: new Date(),
  });
}

async function seed() {
  const owner = await makeUser();
  await quotaRepo.upsertSerpDepth(owner.id, SCENARIO_DEPTH, owner.id);
  const project = await makeProject({
    userId: owner.id,
    rootUrl: "https://own.de/",
  });
  for (const entry of SCENARIO_KEYWORDS) {
    const unit = await makeSerpKeyword({
      keyword: entry.keyword,
      normalizedKeyword: entry.keyword,
      fetchFrequency: "high",
    });
    await makeTrackedKeyword({
      projectId: project.id,
      serpKeywordId: unit.id,
      keyword: entry.keyword,
      normalizedKeyword: entry.keyword,
      fetchFrequency: "high",
      activatedAt: new Date(Date.now() - 30 * 86_400_000),
    });
    await storedDay(unit.id, BEFORE, entry.before);
    await storedDay(unit.id, AFTER, entry.after);
  }
  return { owner, project };
}

describeIntegration(
  "keywords leaving or entering a complete list (RANKH-148)",
  () => {
    it("are winners and losers in the list, the counts, the share, the dashboard and the mail", () =>
      withCleanDb(async () => {
        const { owner, project } = await seed();

        /* The listing: a state of its own, `change` stays null. */
        const dtos = await listTrackedKeywordDtos(project.id, "own.de");
        const jena = dtos.find((dto) => dto.keyword === "zahnarzt jena")!;
        expect(jena).toMatchObject({
          position: null,
          previousPosition: 4,
          positionUnknown: false,
          change: null,
          movement: { kind: "left", from: 4, depth: 30 },
        });
        expect(
          dtos.find((dto) => dto.keyword === "zahnarzt gera"),
        ).toMatchObject({
          change: null,
          movement: { kind: "entered", to: 4, depth: 30 },
        });

        /* "Bewegte Keywords". */
        const summary = summarizeRankings(dtos);
        expect(summary).toMatchObject({
          improved: SCENARIO_EXPECTED.improved,
          declined: SCENARIO_EXPECTED.declined,
          movedOn: { from: AFTER, to: AFTER },
        });

        /* The shared overview. */
        const share = await buildOverviewView({
          projectId: project.id,
          projectCuid: project.cuid,
          rootUrl: "https://own.de/",
          domain: "own.de",
          periodDays: 7,
          from: day(-7),
          to: day(0),
          now: new Date(),
        });
        expect(share.data.losers.map((row) => row.keyword)).toEqual(
          SCENARIO_EXPECTED.losers,
        );
        expect(share.data.winners.map((row) => row.keyword)).toEqual(
          SCENARIO_EXPECTED.winners,
        );
        expect(share.data.losers[0]).toEqual({
          keyword: "zahnarzt jena",
          position: null,
          change: null,
          crossed: { kind: "left", depth: 30 },
          measuredOn: AFTER,
        });
        expect(share.data.losersAsOf).toEqual({ from: AFTER, to: AFTER });

        /* The project dashboard. */
        const dashboard = (
          await getProjectMovers(owner.id, project.cuid, {
            country: "all",
            startDate: day(-14),
            endDate: day(0),
            compare: "previous",
          })
        ).movers.filter((row) => row.source === "serp");
        expect(dashboard.map((row) => row.label)).toEqual([
          ...SCENARIO_EXPECTED.winners,
          ...SCENARIO_EXPECTED.losers,
        ]);
        expect(
          dashboard.find((row) => row.label === "zahnarzt jena"),
        ).toMatchObject({
          delta: null,
          before: 4,
          after: null,
          movement: { kind: "left", from: 4, depth: 30 },
        });

        /* The weekly mail, the earlier day's week against the later one's. */
        const weeks = await loadSummaryWeeks(
          project.id,
          "own.de",
          { startDate: AFTER, endDate: AFTER },
          { startDate: BEFORE, endDate: BEFORE },
        );
        const serpBlock = summarizeWeek(weeks.rows);
        expect(serpBlock.losers.map((row) => row.keyword)).toEqual(
          SCENARIO_EXPECTED.losers,
        );
        expect(serpBlock.winners.map((row) => row.keyword)).toEqual(
          SCENARIO_EXPECTED.winners,
        );
        /* "Top 10 verlassen" counts as before: Jena (4 → out) and Weimar (5 → 25). */
        expect(serpBlock.leftTop10).toBe(2);

        for (const locale of ["de", "en"] as const) {
          const html = rankingSummary({
            locale,
            projectName: "Own",
            weekNumber: 52,
            periodStart: AFTER,
            periodEnd: AFTER,
            link: "https://app.example/p",
            reportSettingsLink: "https://app.example/p/settings",
            serp: serpBlock,
            gsc: null,
          });
          /* The old and the new place, past the depth as "30+" (RANKH-148). */
          expect(html).toContain("4 → 30+");
          expect(html).toContain("30+ → 4");
          expect(html).toContain("5 → 25");
        }
      }));
  },
);
