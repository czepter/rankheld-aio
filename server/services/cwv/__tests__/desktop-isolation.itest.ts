import { beforeEach, expect, it } from "vitest";

import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import { buildOnpageDailySnapshot } from "#server/services/pages/onpage-rollup";
import { getProjectMovers } from "#server/services/performance/movers";
import { getProjectPageDetail } from "#server/services/performance/page-detail";
import {
  getProjectPages,
  getProjectPagesTechnicalOverview,
} from "#server/services/performance/pages-list";
import {
  makeCwvRun,
  makeDaily,
  makeGscProperty,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, truncateAll } from "#server/test/harness";

const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

let userId: string;
let projectId: number;
let projectCuid: string;
let pageId: number;
let pageCuid: string;

const filters = {
  country: "all",
  startDate: isoDay(daysAgo(14)),
  endDate: isoDay(daysAgo(1)),
  compare: "previous" as const,
};

/** Every reader of mobile runs, with the numbers it returns. */
async function readEverything() {
  const technical = await getProjectPagesTechnicalOverview(
    userId,
    projectCuid,
    filters,
  );
  const list = await getProjectPages(
    userId,
    projectCuid,
    filters,
    "all" as never,
    true,
  );
  const detail = await getProjectPageDetail(
    userId,
    projectCuid,
    pageCuid,
    filters,
  );
  const movers = await getProjectMovers(userId, projectCuid, filters);
  const rollup = await buildOnpageDailySnapshot(projectId, isoDay(new Date()));
  const prior = await gscDailyRepo.priorWindowClicksAndCtrWithCwvPerformance(
    projectId,
    isoDay(daysAgo(30)),
    isoDay(new Date()),
    daysAgo(30),
    new Date(Date.now() + DAY),
  );
  return {
    technical,
    list: { ...list, generatedAt: undefined },
    cwv: detail.cwv,
    movers,
    rollup: { ...rollup, createdAt: undefined },
    prior,
  };
}

describeIntegration("desktop runs and the mobile readers", () => {
  beforeEach(async () => {
    await truncateAll();
    userId = (await makeUser()).id;
    const project = await makeProject({ userId });
    projectId = project.id;
    projectCuid = project.cuid;
    const page = await makePage({
      projectId,
      url: "https://example.com/blog/post",
    });
    pageId = page.id;
    pageCuid = page.cuid;
    const property = await makeGscProperty({ projectId, userId });
    await makeDaily({
      propertyId: property.id,
      date: isoDay(daysAgo(3)),
      clicks: 10,
      ctr: 0.1,
    });
    await makeCwvRun({
      pageId,
      projectId,
      capturedAt: daysAgo(8),
      lcp: 2,
      cls: 0.05,
      performanceScore: 85,
    });
    await makeCwvRun({
      pageId,
      projectId,
      capturedAt: daysAgo(2),
      lcp: 3.4,
      cls: 0.08,
      inp: 180,
      performanceScore: 70,
    });
  });

  it("changes no number of the pages list, page detail, movers, rollup or prior window", async () => {
    const before = await readEverything();
    expect(before.cwv).toMatchObject({
      lcp: { value: 3.4 },
      inp: null,
      device: "mobile",
    });
    expect(before.prior.avgPerformanceScore).toBe(77);

    // Newer than every mobile run, and as bad as it gets.
    await makeCwvRun({
      pageId,
      projectId,
      device: "desktop",
      capturedAt: daysAgo(1),
      lcp: 9,
      cls: 0.9,
      inp: 900,
      performanceScore: 5,
    });
    await makeCwvRun({
      pageId,
      projectId,
      device: "desktop",
      capturedAt: daysAgo(9),
      lcp: 0.5,
      cls: 0,
      performanceScore: 100,
    });

    expect(await readEverything()).toEqual(before);
  });
});
