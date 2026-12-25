import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import {
  accountQuotas,
  serpMeasurements,
  trackedKeywords,
} from "#server/db/schema.postgres";
import type { RankingAlertProps } from "#server/emails/templates/rankingAlert";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { runRankingAlertsForProject } from "#server/services/notifications/ranking-alerts";
import {
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

// A query is one request to Google through DataForSEO, a measurement is the
// stored result of a unit for one day. Not run in the implementing session
// (no Postgres); runs against TEST_DATABASE_URL only.

const DOMAIN = "meinshop.de";

async function markerOf(id: number) {
  const [row] = await db
    .select({ marker: trackedKeywords.alertEvaluatedThrough })
    .from(trackedKeywords)
    .where(eq(trackedKeywords.id, id));
  return row!.marker;
}

async function setup() {
  const owner = await makeUser();
  const project = await makeProject({
    userId: owner.id,
    rootUrl: `https://${DOMAIN}/`,
  });
  const unit = await makeSerpKeyword({
    keyword: "laufschuhe",
    normalizedKeyword: "laufschuhe",
  });
  const tracking = await makeTrackedKeyword({
    projectId: project.id,
    serpKeywordId: unit.id,
    keyword: "laufschuhe",
    normalizedKeyword: "laufschuhe",
    activatedAt: new Date("2026-01-01T00:00:00.000Z"),
  });
  return { owner, project, unit, tracking };
}

const own = (rank: number) => ({
  rank,
  url: `https://${DOMAIN}/p`,
  domain: DOMAIN,
  title: "own",
});

describeIntegration("ranking alert freshness", () => {
  it("migration 0041 adds alert_evaluated_through as NULL for existing rows", async () => {
    await withCleanDb(async () => {
      const { tracking } = await setup();
      expect(await markerOf(tracking.id)).toBeNull();
    });
  });

  it("advanceAlertEvaluatedThrough sets, raises and never lowers the marker", async () => {
    await withCleanDb(async () => {
      const { tracking } = await setup();

      await trackedKeywordRepo.advanceAlertEvaluatedThrough([
        { id: tracking.id, date: "2026-11-05" },
      ]);
      expect(await markerOf(tracking.id)).toBe("2026-11-05");

      await trackedKeywordRepo.advanceAlertEvaluatedThrough([
        { id: tracking.id, date: "2026-11-01" },
      ]);
      expect(await markerOf(tracking.id)).toBe("2026-11-05");

      // Duplicate ids in one call: the newest date wins.
      await trackedKeywordRepo.advanceAlertEvaluatedThrough([
        { id: tracking.id, date: "2026-11-09" },
        { id: tracking.id, date: "2026-11-07" },
      ]);
      expect(await markerOf(tracking.id)).toBe("2026-11-09");

      await trackedKeywordRepo.advanceAlertEvaluatedThrough([]);
      expect(await markerOf(tracking.id)).toBe("2026-11-09");
    });
  });

  it("mails a weekly unit's jump once over consecutive nightly runs", async () => {
    await withCleanDb(async () => {
      const { owner, project, unit, tracking } = await setup();
      await db
        .update(trackedKeywords)
        .set({ alertEvaluatedThrough: "2026-10-25" })
        .where(eq(trackedKeywords.id, tracking.id));
      // Position 25 needs a depth of at least 30 to be seen (RANKH-106).
      await db
        .insert(accountQuotas)
        .values({ userId: owner.id, serpDepth: 30 });
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date: "2026-10-25",
        items: [own(12)],
        fetchedAt: new Date("2026-10-25T04:00:00.000Z"),
      });
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date: "2026-11-02",
        items: [own(25)],
        fetchedAt: new Date("2026-11-02T04:00:00.000Z"),
      });
      await db.insert(serpMeasurements).values({
        serpKeywordId: unit.id,
        date: "2026-11-02",
        status: "ok",
        depthRequested: 30,
        depthFetched: 30,
        pagesRequested: 3,
        pagesOk: 3,
        startedAt: new Date("2026-11-02T03:59:00.000Z"),
        finishedAt: new Date("2026-11-02T04:00:00.000Z"),
      });

      const sent: RankingAlertProps[] = [];
      const keys = new Set<string>();
      const context = {
        projectId: project.id,
        projectCuid: project.cuid,
        projectName: DOMAIN,
        rootUrl: `https://${DOMAIN}/`,
        ownerEmail: `${owner.id}@example.com`,
        mailsEnabled: true,
        weeklyReportEnabled: true,
        ownerName: "Owner",
        ownerLocale: "de" as const,
      };

      for (const day of ["02", "03", "04", "05", "06", "07", "08", "09"]) {
        await runRankingAlertsForProject(context, {
          now: () => new Date(`2026-11-${day}T06:15:00.000Z`),
          reserve: async (key) => !keys.has(key) && Boolean(keys.add(key)),
          release: async (key) => {
            keys.delete(key);
          },
          send: (async ({ props }: { props: RankingAlertProps }) => {
            sent.push(props);
          }) as never,
        });
      }

      expect(sent).toHaveLength(1);
      expect(sent[0]!.alerts).toEqual([
        expect.objectContaining({
          kind: "drop",
          previousPosition: 12,
          position: 25,
          measuredOn: "2026-11-02",
        }),
      ]);
      expect(await markerOf(tracking.id)).toBe("2026-11-02");
    });
  });

  // RANKH-2: the own result is found by domain, not by URL or target page.
  it("raises no loss alert when another URL of the domain takes over the rank", async () => {
    await withCleanDb(async () => {
      const { owner, project, unit, tracking } = await setup();
      await db
        .update(trackedKeywords)
        .set({
          alertEvaluatedThrough: "2026-11-01",
          targetPageUrl: `https://${DOMAIN}/alt`,
        })
        .where(eq(trackedKeywords.id, tracking.id));
      for (const [date, url] of [
        ["2026-11-01", `https://${DOMAIN}/alt`],
        ["2026-11-02", `https://www.${DOMAIN}/ratgeber/neu`],
      ] as const) {
        await makeSerpRanking({
          serpKeywordId: unit.id,
          date,
          items: [{ ...own(4), url }],
          fetchedAt: new Date(`${date}T04:00:00.000Z`),
        });
      }

      const sent: RankingAlertProps[] = [];
      const result = await runRankingAlertsForProject(
        {
          projectId: project.id,
          projectCuid: project.cuid,
          projectName: DOMAIN,
          rootUrl: `https://${DOMAIN}/`,
          ownerEmail: `${owner.id}@example.com`,
          mailsEnabled: true,
          weeklyReportEnabled: true,
          ownerName: "Owner",
          ownerLocale: "de",
        },
        {
          now: () => new Date("2026-11-02T06:15:00.000Z"),
          reserve: async () => true,
          release: async () => {},
          send: (async ({ props }: { props: RankingAlertProps }) => {
            sent.push(props);
          }) as never,
        },
      );

      expect(result).toEqual({ status: "skipped", reason: "no_alerts" });
      expect(sent).toHaveLength(0);
      // Evaluated, not merely skipped: the new day was compared.
      expect(await markerOf(tracking.id)).toBe("2026-11-02");
    });
  });
  // The nightly mail that said "Neu in Top 10" for a keyword that had been in
  // the top 10 three days earlier, and never mentioned that it jumps around.
  it("mails a return to the top 10 with the keyword's volatility", async () => {
    await withCleanDb(async () => {
      const { owner, project, unit, tracking } = await setup();
      await db
        .update(trackedKeywords)
        .set({ alertEvaluatedThrough: "2026-12-14" })
        .where(eq(trackedKeywords.id, tracking.id));
      const series = [
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        3,
        6,
        6,
        6,
        6,
        7,
        5,
        13,
        17,
        9,
      ];
      for (const [i, rank] of series.entries()) {
        const date = new Date(Date.UTC(2026, 10, 29 + i))
          .toISOString()
          .slice(0, 10);
        await makeSerpRanking({
          serpKeywordId: unit.id,
          date,
          items: rank === null ? [] : [own(rank)],
          fetchedAt: new Date(`${date}T04:00:00.000Z`),
        });
      }

      const sent: RankingAlertProps[] = [];
      await runRankingAlertsForProject(
        {
          projectId: project.id,
          projectCuid: project.cuid,
          projectName: DOMAIN,
          rootUrl: `https://${DOMAIN}/`,
          ownerEmail: `${owner.id}@example.com`,
          mailsEnabled: true,
          weeklyReportEnabled: true,
          ownerName: "Owner",
          ownerLocale: "de",
        },
        {
          now: () => new Date("2026-12-15T06:15:00.000Z"),
          reserve: async () => true,
          release: async () => {},
          send: (async ({ props }: { props: RankingAlertProps }) => {
            sent.push(props);
          }) as never,
        },
      );

      expect(sent).toHaveLength(1);
      expect(sent[0]!.alerts).toEqual([
        expect.objectContaining({
          kind: "reentered_top10",
          previousPosition: 17,
          position: 9,
          measuredOn: "2026-12-15",
          volatility: { best: 3, worst: 17, unranked: false, measurements: 10 },
        }),
      ]);
    });
  });
});
