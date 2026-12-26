/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";

// RANKH-115: every reader treats a list that ends before the measurement depth
// without the own page as unknown, never as a loss. Old rows of that kind are
// stored as `ok` with depth 50 and fewer results; only the count gives them
// away. Since RANKH-169 that holds for a list ending before Platz 30: one that
// reached 30 counts as measured to 30 (see the block at the end).

const data = vi.hoisted(() => ({
  depth: 50,
  days: [] as {
    serpKeywordId: number;
    date: string;
    items: unknown;
    features: string[];
    resultCount: number;
    fetchedAt: Date;
  }[],
  marker: null as string | null,
  competitors: [] as { domain: string; label: string | null }[],
}));

const between = (from: string, to = "9999-12-31") =>
  data.days
    .filter((day) => day.date >= from && day.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date));

const stored = async (rows: typeof data.days, domain: string) =>
  (await import("#server/test/own-position-rows")).withStoredOwn(rows, domain);

vi.mock("#server/db", () => ({ db: {} }));
vi.mock("#server/services/serp/depth", () => ({
  serpDepthOfProject: async () => data.depth,
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  // As the old rows were stored: ok, fetched to the requested depth.
  findRestoredFromWeb: async () => false,
  listByUnitsInRange: async () =>
    data.days.map((day) => ({
      serpKeywordId: day.serpKeywordId,
      date: day.date,
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
    })),
}));
vi.mock("#server/repositories/serp-own-position.repo", () => ({
  listSummariesSince: async (_ids: number[], domain: string, from: string) =>
    stored(between(from).reverse(), domain),
  listRange: async (_ids: number[], domain: string, from: string, to: string) =>
    stored(between(from, to), domain),
  listRangeWithFeatures: async () => [],
  listLatestDay: async (_ids: number[], domain: string) => {
    const measuredOn = between("").at(-1)!.date;
    return {
      measuredOn,
      rows: await stored(between(measuredOn), domain),
    };
  },
}));
vi.mock("#server/repositories/serp-ranking.repo", () => ({
  RECENT_RANKINGS_LOOKBACK_DAYS: 90,
  recentRankingsLowerBound: () => "2026-08-01",
  listBySerpKeywordIdInRange: async (_id: number, from: string, to: string) =>
    between(from, to),
  findLatestBySerpKeywordId: async () => between("").at(-1),
  listBySerpKeywordIds: async () => between("").reverse(),
  listRecentBySerpKeywordId: async (_id: number, limit: number) =>
    between("").reverse().slice(0, limit),
}));
vi.mock("#server/repositories/project.repo", () => ({
  findOwnProfileUrlsById: async () => [],
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => {
  const row = () => ({
    id: 1,
    cuid: "tk",
    keyword: "kw",
    normalizedKeyword: "kw",
    serpKeywordId: 1,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    activatedAt: new Date("2026-01-01T00:00:00.000Z"),
    alertEvaluatedThrough: data.marker,
    active: true,
    groupId: null,
    source: "manual",
    targetPageUrl: null,
    fetchFrequency: "high",
  });
  return {
    listByProjectOrderedByCreatedAtDesc: async () => [row()],
    findByProjectAndCuid: async () => row(),
    listByProject: async () => [row()],
    listActiveSerpKeywordIdsByProject: async () => [{ serpKeywordId: 1 }],
  };
});
vi.mock("#server/repositories/serp-keyword.repo", () => {
  const unit = {
    id: 1,
    keyword: "kw",
    normalizedKeyword: "kw",
    device: "desktop",
    locationCode: 2276,
    languageCode: "de",
    fetchFrequency: "high",
  };
  return {
    findById: async () => unit,
    findByIds: async () => [unit],
    findVolumeByUnit: async () => null,
    findVolumesByNormalizedKeywords: async () => [],
  };
});
vi.mock("#server/repositories/serp-keyword-frequency-change.repo", () => ({
  listSince: async () => [],
}));
vi.mock("#server/repositories/serp-task-log.repo", () => ({
  findOpenSerpKeywordIds: async () => [],
}));
vi.mock("#server/repositories/serp-day-withheld.repo", () => ({
  listDates: async () => [],
}));
vi.mock("#server/repositories/keyword-target-page.repo", () => ({
  findKeywordQueryByProjectAndNormalizedQuery: async () => null,
}));
vi.mock("#server/repositories/dataforseo-location.repo", () => ({
  listByCodes: async () => [],
}));
vi.mock("#server/repositories/tracked-competitor.repo", () => ({
  listByProject: async () => data.competitors,
}));
vi.mock("#server/repositories/tracked-keyword-group.repo", () => ({
  listByProject: async () => [],
  listRulesByGroupIds: async () => [],
}));
vi.mock("#server/repositories/page.repo", () => ({
  listByProjectId: async () => [],
}));

import { loadAlertCandidates } from "#server/services/notifications/alert-candidates";
import { detectKeywordAlerts } from "#server/services/notifications/alert-rules";
import { loadKeywordWeeks } from "#server/services/notifications/ranking-summary";
import { loadPositions } from "#server/services/share/positions";
import { getTrackedKeywordDetail } from "../detail";
import { getTrackedKeywordHistory } from "../history";
import { getTrackedKeywordSnapshot } from "../snapshot";
import { listTrackedKeywordDtos } from "../list";
import {
  getProjectSerpLatestDayBreakdown,
  getProjectSerpTrend,
  getProjectSerpWindowSummary,
} from "../trend";

const DOMAIN = "example.com";

/** A list of `length` results with the own page at `own`, if it is in it. */
function day(date: string, own: number | null, length = 50) {
  const items = Array.from({ length }, (_, i) => {
    const domain = i + 1 === own ? DOMAIN : `other${i}.com`;
    return { rank: i + 1, domain, url: `https://${domain}/`, title: domain };
  });
  return {
    serpKeywordId: 1,
    date,
    items,
    features: [],
    resultCount: length,
    fetchedAt: new Date(`${date}T04:00:00.000Z`),
  };
}

/** A list that ended before Platz 30: it does not count as measured. */
const short = (date: string, own: number | null = null) => day(date, own, 20);

const trackedKeyword = async () =>
  (await listTrackedKeywordDtos(1, DOMAIN))[0]!;

beforeEach(() => {
  data.depth = 50;
  data.marker = null;
  data.competitors = [];
  data.days = [day("2026-11-08", 11), short("2026-11-09")];
});

describe("keyword list", () => {
  it("shows a missing page in a short list as unknown", async () => {
    expect(await trackedKeyword()).toMatchObject({
      position: null,
      positionUnknown: true,
      checkedDepth: 20,
      change: null,
    });
  });

  it("shows the position when the page is in the short list", async () => {
    data.days = [day("2026-11-08", 11), short("2026-11-09", 14)];
    expect(await trackedKeyword()).toMatchObject({
      position: 14,
      positionUnknown: false,
      change: -3,
    });
  });

  it("compares with the last known position", async () => {
    data.days.push(day("2026-11-10", 9));
    expect(await trackedKeyword()).toMatchObject({
      position: 9,
      previousPosition: 11,
      change: 2,
    });
  });
});

describe("alerts", () => {
  const alerts = async () => {
    const [candidate] = await loadAlertCandidates(
      1,
      DOMAIN,
      new Date("2026-11-10T06:15:00.000Z"),
    );
    return detectKeywordAlerts(
      candidate!.dto,
      "2026-11-10",
      candidate!.history,
    );
  };

  it("raises no alert for a short list without the page", async () => {
    data.marker = "2026-11-08";
    expect(await alerts()).toEqual([]);
  });

  it("reports lost against the last known position", async () => {
    data.marker = "2026-11-09";
    data.days.push(day("2026-11-10", null));
    expect(await alerts()).toMatchObject([
      { kind: "lost", previousPosition: 11 },
    ]);
  });

  it("counts 30 results as complete at a measurement depth of 30", async () => {
    data.depth = 30;
    data.marker = "2026-11-09";
    data.days = [day("2026-11-09", 11), day("2026-11-10", null, 30)];
    expect(await alerts()).toMatchObject([{ kind: "lost" }]);
  });
});

describe("snapshot movement", () => {
  it("compares two lists only as far as both were checked", async () => {
    const snapshot = await getTrackedKeywordSnapshot(1, DOMAIN, "tk");

    // The 30 URLs below Platz 20 were not looked at today: none of them left.
    expect(snapshot).toMatchObject({
      movement: { entered: 1, left: 1 },
      comparedDepth: 20,
    });
  });
});

// RANKH-136: the competitor rail of the keyword page.
describe("snapshot competitors", () => {
  const rail = async () => {
    data.competitors = [
      { domain: "other2.com", label: null },
      { domain: "absent.com", label: null },
    ];
    return (await getTrackedKeywordSnapshot(1, DOMAIN, "tk"))!.competitors;
  };

  it("marks a competitor missing from a short list as unknown", async () => {
    const [listed, missing] = await rail();
    expect(listed).toMatchObject({ rank: 3 });
    expect(listed!.positionUnknown).toBeUndefined();
    expect(missing).toMatchObject({
      rank: null,
      positionUnknown: true,
      checkedDepth: 20,
    });
  });

  it("marks it on the first measured day too", async () => {
    data.days = [short("2026-11-09")];
    expect((await rail())[1]).toMatchObject({ positionUnknown: true });
  });

  it("keeps it as not listed on a complete list", async () => {
    data.days = [day("2026-11-09", 11)];
    expect((await rail())[1]!.positionUnknown).toBeUndefined();
  });
});

describe("history and detail", () => {
  it("marks the point as unknown", async () => {
    const points = await getTrackedKeywordHistory(
      1,
      DOMAIN,
      "tk",
      "2026-11-08",
      "2026-11-09",
    );
    expect(points).toMatchObject([
      { exactRank: 11, rankUnknown: false, listShort: false, checkedDepth: 50 },
      {
        exactRank: null,
        rankUnknown: true,
        listShort: true,
        checkedDepth: 20,
        // Top 20 against top 20: one URL in, one out. Not the 30 below.
        serpMovement: 2,
      },
    ]);
  });

  it("leaves unknown days out of the figures", async () => {
    const detail = await getTrackedKeywordDetail(1, DOMAIN, "tk", {
      startDate: "2026-11-08",
      endDate: "2026-11-09",
      compare: "previous",
    });
    expect(detail).toMatchObject({
      position: null,
      positionUnknown: true,
      checkedDepth: 20,
      measuredDays: 1,
      foundDays: 1,
      worstPosition: 11,
    });
  });
});

describe("trend and visibility", () => {
  it("draws a gap on the unknown day", async () => {
    const trend = await getProjectSerpTrend(
      1,
      DOMAIN,
      "2026-11-08",
      "2026-11-09",
    );
    expect(trend[1]).toMatchObject({
      rankingCount: null,
      visibilityScore: null,
      unknownCount: 1,
    });
  });

  it("does not average an unknown day into the window visibility", async () => {
    const known = await getProjectSerpWindowSummary(
      1,
      DOMAIN,
      "2026-11-08",
      "2026-11-08",
    );
    const both = await getProjectSerpWindowSummary(
      1,
      DOMAIN,
      "2026-11-08",
      "2026-11-09",
    );
    expect(both.visibilityScore).toBe(known.visibilityScore);
  });

  it("puts an unknown keyword into no rank bucket", async () => {
    const { rankBuckets } = await getProjectSerpLatestDayBreakdown(
      1,
      DOMAIN,
      "2026-11-08",
      "2026-11-09",
    );
    expect(Object.values(rankBuckets).every((count) => count === 0)).toBe(true);
  });
});

describe("weekly summary and share view", () => {
  it("keeps the week's last known rank", async () => {
    data.days = [day("2026-11-02", 11), short("2026-11-04")];
    const [row] = await loadKeywordWeeks(
      1,
      DOMAIN,
      { startDate: "2026-11-02", endDate: "2026-11-08" },
      { startDate: "2026-10-26", endDate: "2026-11-01" },
    );
    expect(row).toMatchObject({ position: 11, measuredCurrent: true });
  });

  it("shares the unknown state and compares with the last known position", async () => {
    const context = { projectId: 1, domain: DOMAIN, to: "2026-11-10" };
    const load = () =>
      loadPositions(context as Parameters<typeof loadPositions>[0], [
        { keyword: "kw", serpKeywordId: 1 },
      ]);
    expect((await load())[0]).toMatchObject({
      position: null,
      positionUnknown: true,
      checkedDepth: 20,
      change: null,
    });
    data.days.push(day("2026-11-10", 9));
    expect((await load())[0]).toMatchObject({ position: 9, change: 2 });
  });
});

// RANKH-169: a list that ended without a hole at Platz 30 counts as measured
// to 30, though the measurement depth is 50. A domain missing from it is not
// found in the top 30; alerts still go by the depth the project measures at.
describe("a list that ended at 30 of 50", () => {
  /** Stored like the rows of 2026-12-16/17: ok, depth 50, 30 results. */
  const thirty = (date: string, own: number | null = null) =>
    day(date, own, 30);

  beforeEach(() => {
    data.days = [day("2026-11-08", 11), thirty("2026-11-09")];
  });

  it("shows the keyword as not found in the top 30", async () => {
    expect(await trackedKeyword()).toMatchObject({
      position: null,
      positionUnknown: false,
      checkedDepth: 30,
    });
  });

  it("gives the day figures in the trend, at the depth checked", async () => {
    const trend = await getProjectSerpTrend(
      1,
      DOMAIN,
      "2026-11-08",
      "2026-11-09",
    );
    expect(trend[1]).toMatchObject({
      rankingCount: 0,
      unknownCount: 0,
      measuredDepth: 30,
    });
    expect(trend[1]!.visibilityScore).not.toBeNull();
  });

  it("counts the keyword as unranked on the latest day, named at 30", async () => {
    const breakdown = await getProjectSerpLatestDayBreakdown(
      1,
      DOMAIN,
      "2026-11-08",
      "2026-11-09",
    );
    expect(breakdown).toMatchObject({
      measuredOn: "2026-11-09",
      measuredDepth: 30,
    });
    expect(breakdown.rankBuckets.unranked).toBe(1);
  });

  it("marks a competitor missing from it as not listed, not unknown", async () => {
    data.competitors = [{ domain: "absent.com", label: null }];
    const [missing] = (await getTrackedKeywordSnapshot(1, DOMAIN, "tk"))!
      .competitors;
    expect(missing).toMatchObject({ rank: null });
    expect(missing!.positionUnknown).toBeUndefined();
  });

  it("closes the week of the weekly mail with not found at depth 30", async () => {
    data.days = [day("2026-11-02", 11), thirty("2026-11-04")];
    const [row] = await loadKeywordWeeks(
      1,
      DOMAIN,
      { startDate: "2026-11-02", endDate: "2026-11-08" },
      { startDate: "2026-10-26", endDate: "2026-11-01" },
    );
    expect(row).toMatchObject({
      position: null,
      measuredCurrent: true,
      depth: 30,
    });
  });

  it("shares the keyword as not found in the top 30", async () => {
    const context = { projectId: 1, domain: DOMAIN, to: "2026-11-10" };
    const [row] = await loadPositions(
      context as Parameters<typeof loadPositions>[0],
      [{ keyword: "kw", serpKeywordId: 1 }],
    );
    expect(row).toMatchObject({
      position: null,
      positionUnknown: false,
      checkedDepth: 30,
    });
  });

  describe("alerts", () => {
    /* As runRankingAlertsForProject reads the candidates: only an
       `evaluate` decision is looked at. */
    const alertsOn = async (runDay: string) => {
      const [candidate] = await loadAlertCandidates(
        1,
        DOMAIN,
        new Date(`${runDay}T06:15:00.000Z`),
      );
      const { decision } = candidate!;
      return decision.kind === "evaluate"
        ? detectKeywordAlerts(
            candidate!.dto,
            decision.current.date,
            candidate!.history,
          )
        : [];
    };

    it("raises no lost alert from it", async () => {
      data.marker = "2026-11-08";
      expect(await alertsOn("2026-11-10")).toEqual([]);
    });

    // The first alert run after the update reads the stored rows of
    // 2026-12-16/17 like every other: no alert for those past days.
    it("raises none from the short lists of 2026-12-16/17", async () => {
      data.marker = "2026-12-15";
      data.days = [
        day("2026-12-15", 11),
        thirty("2026-12-16"),
        thirty("2026-12-17"),
      ];
      expect(await alertsOn("2026-12-18")).toEqual([]);
    });

    it("still reports lost once a list reaches the depth again", async () => {
      data.marker = "2026-11-09";
      data.days.push(day("2026-11-10", null));
      expect(await alertsOn("2026-11-10")).toMatchObject([
        { kind: "lost", previousPosition: 11 },
      ]);
    });

    it("reports lost from a gapless list ending at 27 at a measurement depth of 30", async () => {
      data.depth = 30;
      data.marker = "2026-11-08";
      data.days = [day("2026-11-08", 11), day("2026-11-09", null, 27)];
      expect(await alertsOn("2026-11-10")).toMatchObject([
        { kind: "lost", previousPosition: 11 },
      ]);
    });

    it("raises no alert from a gapless list ending at 27 of 50 while Google reports more", async () => {
      data.marker = "2026-11-08";
      data.days = [
        day("2026-11-08", 11),
        { ...day("2026-11-09", null, 27), seResultsCount: 4200 },
      ];
      expect(await alertsOn("2026-11-10")).toEqual([]);
    });

    it("reports lost from a list of 30 at a measurement depth of 30", async () => {
      data.depth = 30;
      data.marker = "2026-11-08";
      expect(await alertsOn("2026-11-10")).toMatchObject([
        { kind: "lost", previousPosition: 11 },
      ]);
    });
  });
});
