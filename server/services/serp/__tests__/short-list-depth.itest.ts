/**
 * One shared unit, two accounts with SERP depths 30 and 50 (RANKH-115 with
 * RANKH-106): a list that ended at 30 is the whole list for the first and
 * unfinished for the second, unless it was the end of the results. The rows
 * of 2026-12-16/17 ended at 30 but were stored as complete at 50.
 */
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";

import { db } from "#server/db";
import { serpMeasurements, serpRankings } from "#server/db/schema.postgres";
import * as quotaRepo from "#server/repositories/account-quota.repo";
import { loadAlertCandidates } from "#server/services/notifications/alert-candidates";
import { detectProjectAlerts } from "#server/services/notifications/alert-rules";
import {
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeTrackedKeywordGroup,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

vi.mock("#server/emails/send", () => ({
  sendEmail: vi.fn(async () => undefined),
}));

const { getTrackedKeywordHistory } = await import("../history");
const { listTrackedKeywordDtos } = await import("../list");
const { buildGroupView } = await import("../../share/group-view");
const { buildKeywordView } = await import("../../share/keyword-view");
const { shouldRecheckMiss } = await import("../miss-recheck");

const day = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** `count` organic results; own.de stands on `ownRank` when given. */
const serp = (count: number, ownRank?: number) =>
  Array.from({ length: count }, (_, index) => {
    const rank = index + 1;
    const domain = rank === ownRank ? "own.de" : `other${rank}.de`;
    return { rank, url: `https://${domain}/`, domain, title: `Seite ${rank}` };
  });

/** A stored day, measured at 50 because of the deeper account. */
async function storedDay(
  serpKeywordId: number,
  date: string,
  items: ReturnType<typeof serp>,
  stored: { status?: "ok" | "partial"; depthFetched?: number } = {},
) {
  await makeSerpRanking({
    serpKeywordId,
    date,
    items,
    fetchedAt: new Date(Date.now() - 12 * 3_600_000),
  });
  const delivered = items.length;
  await db.insert(serpMeasurements).values({
    serpKeywordId,
    date,
    status: stored.status ?? (delivered < 50 ? "partial" : "ok"),
    depthRequested: 50,
    depthFetched: stored.depthFetched ?? delivered,
    pagesRequested: 5,
    pagesOk: delivered / 10,
    failedPages: [],
    provider: "dataforseo",
    startedAt: new Date(),
    finishedAt: new Date(),
  });
}

async function seed() {
  const unit = await makeSerpKeyword({
    keyword: "kurze liste",
    normalizedKeyword: "kurze liste",
    fetchFrequency: "high",
  });
  const sides = [];
  for (const depth of [30, 50]) {
    const owner = await makeUser();
    await quotaRepo.upsertSerpDepth(owner.id, depth, owner.id);
    const project = await makeProject({
      userId: owner.id,
      rootUrl: "https://own.de/",
    });
    const tracked = await makeTrackedKeyword({
      projectId: project.id,
      serpKeywordId: unit.id,
      keyword: "kurze liste",
      normalizedKeyword: "kurze liste",
      fetchFrequency: "high",
      activatedAt: new Date(Date.now() - 30 * 86_400_000),
    });
    sides.push({ projectId: project.id, cuid: tracked.cuid });
  }
  await storedDay(unit.id, day(-2), serp(50, 11));
  await storedDay(unit.id, day(-1), serp(30));
  return { unit, shallow: sides[0]!, deep: sides[1]! };
}

async function read(side: { projectId: number; cuid: string }) {
  const [dto] = await listTrackedKeywordDtos(side.projectId, "own.de");
  const history = await getTrackedKeywordHistory(
    side.projectId,
    "own.de",
    side.cuid,
    day(-1),
    day(-1),
  );
  const candidates = await loadAlertCandidates(
    side.projectId,
    "own.de",
    new Date(Date.now() + 6 * 3_600_000),
  );
  const alerts = detectProjectAlerts(
    candidates.map((entry) => ({
      keyword: entry.dto,
      measuredOn: day(-1),
      history: entry.history,
    })),
  );
  return { dto: dto!, point: history!.at(-1)!, alerts };
}

describeIntegration("a short list and two account depths", () => {
  it("is complete at depth 30 and unknown at depth 50", () =>
    withCleanDb(async () => {
      const { unit, shallow, deep } = await seed();

      const at30 = await read(shallow);
      expect(at30.dto).toMatchObject({
        position: null,
        positionUnknown: false,
        previousPosition: 11,
      });
      expect(at30.point).toMatchObject({ exactRank: null, rankUnknown: false });
      expect(at30.alerts).toEqual([expect.objectContaining({ kind: "lost" })]);

      const at50 = await read(deep);
      expect(at50.dto).toMatchObject({
        position: null,
        positionUnknown: true,
        checkedDepth: 30,
      });
      expect(at50.point).toMatchObject({ rankUnknown: true, checkedDepth: 30 });
      expect(at50.alerts).toEqual([]);

      // The deeper account last knew rank 11: a complete miss is checked again.
      await expect(
        shouldRecheckMiss(unit.id, day(0), serp(50), 50),
      ).resolves.toBe(true);
    }));

  it("is complete for both when the list was the end of the results", () =>
    withCleanDb(async () => {
      const { unit, shallow, deep } = await seed();
      await db
        .update(serpRankings)
        .set({ seResultsCount: 30 })
        .where(eq(serpRankings.serpKeywordId, unit.id));

      for (const side of [shallow, deep]) {
        const { dto, point } = await read(side);
        expect(dto).toMatchObject({ position: null, positionUnknown: false });
        expect(point.rankUnknown).toBe(false);
      }
      expect((await read(deep)).alerts).toEqual([
        expect.objectContaining({ kind: "lost" }),
      ]);
    }));
});

/** A project of an account at depth 50 whose keyword sits in a group. */
async function seedLegacy() {
  const unit = await makeSerpKeyword({
    keyword: "alte liste",
    normalizedKeyword: "alte liste",
    fetchFrequency: "high",
  });
  const owner = await makeUser();
  await quotaRepo.upsertSerpDepth(owner.id, 50, owner.id);
  const project = await makeProject({
    userId: owner.id,
    rootUrl: "https://own.de/",
  });
  const group = await makeTrackedKeywordGroup({
    projectId: project.id,
    name: "Gruppe",
  });
  const tracked = await makeTrackedKeyword({
    projectId: project.id,
    serpKeywordId: unit.id,
    keyword: "alte liste",
    normalizedKeyword: "alte liste",
    fetchFrequency: "high",
    groupId: group.id,
  });
  await storedDay(unit.id, day(-2), serp(50, 11));
  await storedDay(unit.id, day(-1), serp(30), {
    status: "ok",
    depthFetched: 50,
  });
  const context = {
    projectId: project.id,
    projectCuid: project.cuid,
    rootUrl: "https://own.de/",
    domain: "own.de",
    periodDays: 28 as const,
    from: day(-27),
    to: day(0),
    now: new Date(),
  };
  return { project, tracked, group, context };
}

describeIntegration("a short list stored as complete", () => {
  it("is read by its result count, in the app and in the share view", () =>
    withCleanDb(async () => {
      const { project, tracked, group, context } = await seedLegacy();
      const unknown = { position: null, positionUnknown: true };

      const inApp = await read({ projectId: project.id, cuid: tracked.cuid });
      expect(inApp.dto).toMatchObject({
        ...unknown,
        checkedDepth: 30,
        previousPosition: 11,
      });
      expect(inApp.point).toMatchObject({
        rankUnknown: true,
        checkedDepth: 30,
      });
      expect(inApp.alerts).toEqual([]);

      const keyword = await buildKeywordView(context, tracked.id);
      expect(keyword.data).toMatchObject({
        ...unknown,
        checkedDepth: 30,
        measurementDepth: 50,
        bestPosition: 11,
        history: [
          { date: day(-2), position: 11, unknown: false, checkedDepth: 50 },
          { date: day(-1), position: null, unknown: true, checkedDepth: 30 },
        ],
      });

      const shared = await buildGroupView(context, group.id);
      expect(shared.data.rows).toEqual([
        expect.objectContaining({ ...unknown, checkedDepth: 30 }),
      ]);
      expect(shared.data.summary).toMatchObject({ top20: 0, top100: 0 });
    }));
});
