import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import {
  accountQuotas,
  serpMeasurements,
  trackedKeywords,
} from "#server/db/schema.postgres";
import type { RankingAlertProps } from "#server/emails/templates/rankingAlert";
import * as serpOwnPositionRepo from "#server/repositories/serp-own-position.repo";
import { runRankingAlertsForProject } from "#server/services/notifications/ranking-alerts";
import { ownPositionRowsForRanking } from "#server/services/serp/own-positions";
import {
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

// RANKH-2: ranking alerts compare the project's domain, not one URL. Each case
// runs the whole way: a stored SERP day with its stored own position, the
// alert run, and the subject and props handed to the mailer.

const DOMAIN = "example.com";
const KEYWORD = "laufschuhe test";
const DEPTH = 30;

type Item = { rank: number; url: string; domain: string; title: string };

const at = (rank: number, url: string): Item => ({
  rank,
  url,
  domain: new URL(url).hostname,
  title: `Treffer ${rank}`,
});

const others = (...ranks: number[]): Item[] =>
  ranks.map((rank) => at(rank, `https://konkurrent-${rank}.example.org/`));

async function setup() {
  const owner = await makeUser();
  const project = await makeProject({
    userId: owner.id,
    rootUrl: `https://${DOMAIN}/`,
  });
  // Positions up to 30 are seen; a day measured to that depth is complete, so
  // a missing own result is a real miss and not an unknown position.
  await db.insert(accountQuotas).values({ userId: owner.id, serpDepth: DEPTH });
  const unit = await makeSerpKeyword({
    keyword: KEYWORD,
    normalizedKeyword: KEYWORD,
  });
  const tracking = await makeTrackedKeyword({
    projectId: project.id,
    serpKeywordId: unit.id,
    keyword: KEYWORD,
    normalizedKeyword: KEYWORD,
    activatedAt: new Date("2026-01-01T00:00:00.000Z"),
  });
  return { owner, project, unit, tracking };
}

/** One measured day as the SERP import leaves it: ranking, measurement, own position. */
async function storeDay(serpKeywordId: number, date: string, items: Item[]) {
  const fetchedAt = new Date(`${date}T04:00:00.000Z`);
  // Only the results a case needs are listed, but the list is a full one: a
  // short result count would read as a list that ended early (RANKH-115).
  await makeSerpRanking({
    serpKeywordId,
    date,
    items,
    fetchedAt,
    resultCount: 100,
  });
  await db.insert(serpMeasurements).values({
    serpKeywordId,
    date,
    status: "ok",
    depthRequested: DEPTH,
    depthFetched: DEPTH,
    pagesRequested: 3,
    pagesOk: 3,
    startedAt: new Date(fetchedAt.getTime() - 60_000),
    finishedAt: fetchedAt,
  });
  await serpOwnPositionRepo.upsertMany(
    await ownPositionRowsForRanking({ serpKeywordId, date, items }),
  );
}

type Sent = { subject: string; props: RankingAlertProps };

async function runAlerts(
  owner: { id: string },
  project: { id: number; cuid: string },
  runDay: string,
) {
  const sent: Sent[] = [];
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
      now: () => new Date(`${runDay}T06:15:00.000Z`),
      reserve: async () => true,
      release: async () => {},
      send: (async ({ subject, props }: Sent) => {
        sent.push({ subject, props });
      }) as never,
    },
  );
  return { result, sent };
}

async function evaluatedThrough(id: number) {
  const [row] = await db
    .select({ marker: trackedKeywords.alertEvaluatedThrough })
    .from(trackedKeywords)
    .where(eq(trackedKeywords.id, id));
  return row!.marker;
}

async function startFrom(
  tracking: { id: number },
  marker: string,
  targetPageUrl: string,
) {
  await db
    .update(trackedKeywords)
    .set({ alertEvaluatedThrough: marker, targetPageUrl })
    .where(eq(trackedKeywords.id, tracking.id));
}

describeIntegration(
  "ranking alert when the ranking page of the domain changes",
  () => {
    it("counts the best page of the domain when old and new page rank on the same day", async () => {
      await withCleanDb(async () => {
        const { owner, project, unit, tracking } = await setup();
        await startFrom(tracking, "2026-11-01", `https://${DOMAIN}/alt`);
        await storeDay(unit.id, "2026-11-01", [
          ...others(1, 2, 3),
          at(4, `https://${DOMAIN}/alt`),
        ]);
        // The target page fell to 15, a new page of the domain holds 4.
        await storeDay(unit.id, "2026-11-02", [
          ...others(1, 2, 3),
          at(4, `https://${DOMAIN}/ratgeber/neu`),
          at(15, `https://${DOMAIN}/alt`),
        ]);

        const { result, sent } = await runAlerts(owner, project, "2026-11-02");

        expect(result).toEqual({ status: "skipped", reason: "no_alerts" });
        expect(sent).toHaveLength(0);
        expect(await evaluatedThrough(tracking.id)).toBe("2026-11-02");
      });
    });

    it("counts a page on a subdomain of the project's domain", async () => {
      await withCleanDb(async () => {
        const { owner, project, unit, tracking } = await setup();
        await startFrom(tracking, "2026-11-01", `https://${DOMAIN}/alt`);
        await storeDay(unit.id, "2026-11-01", [
          ...others(1, 2, 3),
          at(4, `https://${DOMAIN}/alt`),
        ]);
        await storeDay(unit.id, "2026-11-02", [
          ...others(1, 2, 3),
          at(4, `https://blog.${DOMAIN}/laufschuhe`),
        ]);

        const { result, sent } = await runAlerts(owner, project, "2026-11-02");

        expect(result).toEqual({ status: "skipped", reason: "no_alerts" });
        expect(sent).toHaveLength(0);
        expect(await evaluatedThrough(tracking.id)).toBe("2026-11-02");
      });
    });

    it("mails the real old and new position when the switch costs places", async () => {
      await withCleanDb(async () => {
        const { owner, project, unit, tracking } = await setup();
        await startFrom(tracking, "2026-11-01", `https://${DOMAIN}/alt`);
        await storeDay(unit.id, "2026-11-01", [
          ...others(1, 2, 3),
          at(4, `https://${DOMAIN}/alt`),
        ]);
        // The target page is gone, another page of the domain ranks 17.
        await storeDay(unit.id, "2026-11-02", [
          ...others(1, 2, 3, 4, 5),
          at(17, `https://www.${DOMAIN}/kategorie/schuhe`),
        ]);

        const { result, sent } = await runAlerts(owner, project, "2026-11-02");

        expect(result).toMatchObject({ status: "sent" });
        expect(sent).toHaveLength(1);
        expect(sent[0]!.props.alerts).toEqual([
          expect.objectContaining({
            kind: "left_top10",
            keyword: KEYWORD,
            previousPosition: 4,
            position: 17,
            measuredOn: "2026-11-02",
          }),
        ]);
        expect(sent[0]!.props.alerts[0]!.kind).not.toBe("lost");
        expect(sent[0]!.subject).toContain("4 → 17");
      });
    });

    it("still mails a loss when no page of the domain ranks, also after a non-target page ranked", async () => {
      await withCleanDb(async () => {
        const { owner, project, unit, tracking } = await setup();
        await startFrom(tracking, "2026-11-01", `https://${DOMAIN}/ziel`);
        // The day before, a page other than the target page held 4.
        await storeDay(unit.id, "2026-11-01", [
          ...others(1, 2, 3),
          at(4, `https://${DOMAIN}/andere-seite`),
        ]);
        await storeDay(unit.id, "2026-11-02", others(1, 2, 3, 4, 5, 6, 7, 8));

        const { result, sent } = await runAlerts(owner, project, "2026-11-02");

        expect(result).toMatchObject({ status: "sent" });
        expect(sent).toHaveLength(1);
        expect(sent[0]!.props.alerts).toEqual([
          expect.objectContaining({
            kind: "lost",
            keyword: KEYWORD,
            previousPosition: 4,
            position: null,
            measuredOn: "2026-11-02",
          }),
        ]);
        expect(sent[0]!.subject).toContain(KEYWORD);
      });
    });
  },
);
