import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SerpFeatureItem } from "~~/shared/types/serp-rankings";

/**
 * A spot in the similar-sites block is not a ranking. The same series is built
 * twice: the only difference is that on the block days one variant also carries
 * an own `compare_sites` item and flag. Neither variant has an organic own
 * result on those days, so every position value must come out identical.
 *
 * The same run covers the DTOs reaching the detail and history services.
 */

const mocks = vi.hoisted(() => ({
  rows: [] as {
    serpKeywordId: number;
    date: string;
    items: unknown;
    features: unknown;
    featureItems: unknown;
    fetchedAt: Date;
  }[],
}));

vi.mock("#server/repositories/account-quota.repo", () => ({
  findSerpDepthByProjectIds: async () => new Map(),
}));
vi.mock("#server/repositories/dataforseo-location.repo", () => ({
  listByCodes: async () => [],
}));
vi.mock("#server/repositories/serp-day-withheld.repo", () => ({
  listDates: vi.fn(async () => []),
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: vi.fn(async () => []),
}));
vi.mock("#server/repositories/serp-ranking.repo", () => ({
  findLatestBySerpKeywordId: async () => mocks.rows.at(-1),
  listBySerpKeywordIdInRange: async (
    _id: number,
    startDate: string,
    endDate: string,
  ) => mocks.rows.filter((r) => r.date >= startDate && r.date <= endDate),
  listItemsByUnitDates: async (
    pairs: { serpKeywordId: number; date: string }[],
  ) =>
    (await import("#server/test/own-position-rows")).itemsOfDays(mocks.rows)(
      pairs,
    ),
  recentRankingsLowerBound: () => "2026-01-01",
}));
vi.mock("#server/repositories/serp-own-position.repo", () => ({
  listSummariesSince: async (_ids: number[], domain: string) =>
    (await import("#server/test/own-position-rows")).withStoredOwn(
      [...mocks.rows].reverse(),
      domain,
    ),
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => {
  const tracked = {
    id: 1,
    cuid: "tk_1",
    keyword: "seo tool",
    normalizedKeyword: "seo tool",
    serpKeywordId: 7,
    source: "manual",
    targetPageUrl: null,
    active: true,
    fetchFrequency: "high",
    groupId: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
  };
  return {
    findByProjectAndCuid: async () => tracked,
    listByProjectOrderedByCreatedAtDesc: async () => [tracked],
  };
});
vi.mock("#server/repositories/serp-keyword.repo", () => {
  const unit = {
    id: 7,
    keyword: "seo tool",
    normalizedKeyword: "seo tool",
    locationCode: 2276,
    languageCode: "de",
    device: "desktop",
  };
  return {
    findById: async () => unit,
    findByIds: async () => [unit],
    findVolumeByUnit: async () => null,
    findVolumesByNormalizedKeywords: async () => [],
  };
});
vi.mock("#server/repositories/tracked-competitor.repo", () => ({
  listByProject: async () => [{ domain: "rival.de", label: null }],
}));
vi.mock("#server/repositories/tracked-keyword-group.repo", () => ({
  listByProject: async () => [],
  listRulesByGroupIds: async () => [],
}));
vi.mock("#server/repositories/page.repo", () => ({
  listByProjectId: async () => [],
}));
vi.mock("#server/repositories/keyword-target-page.repo", () => ({
  findKeywordQueryByProjectAndNormalizedQuery: async () => null,
}));
vi.mock("#server/repositories/gsc-property.repo", () => ({
  findByProjectIds: async () => [],
}));
vi.mock("#server/repositories/gsc-daily-query.repo", () => ({
  queryDetailTrendRows: async () => [],
}));

const { getTrackedKeywordDetail } = await import("../detail");
const { getTrackedKeywordHistory } = await import("../history");
const { buildTrackedKeywordDtos, pickLatestTwo } = await import("../list");
const { meanVisibilityWeight, toItems } = await import("../ranking-shapes");
const { ownRankForDomain } =
  await import("#server/workers/lib/serp/dataforseo");

const DOMAIN = "acme.de";
const FILTERS = {
  startDate: "2026-08-08",
  endDate: "2026-08-20",
  compare: "previous" as const,
};

const date = (day: number) => `2026-08-${String(day).padStart(2, "0")}`;

// Days 1-7 rank organically (a full rolling window, partly in the comparison
// window). Days 8-16 and the latest day 20 are the block days: more than seven
// in a row, so a leaking block spot would also fill a rolling window. Days
// 17-19 rank again.
const ORGANIC: Record<number, number> = {
  1: 12,
  2: 11,
  3: 10,
  4: 9,
  5: 8,
  6: 7,
  7: 6,
  17: 14,
  18: 11,
  19: 9,
};
const BLOCK_DAYS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 20];

function buildRows(withOwnBlock: boolean) {
  return Array.from({ length: 20 }, (_, index) => {
    const day = index + 1;
    const organicRank = ORGANIC[day];
    const items = [
      { rank: 1, url: "https://rival.de/", domain: "rival.de", title: "R" },
      ...(organicRank
        ? [
            {
              rank: organicRank,
              url: "https://acme.de/page",
              domain: "acme.de",
              title: "Acme",
            },
          ]
        : []),
    ];
    const blockEntry: SerpFeatureItem = {
      type: "compare_sites",
      rank: 3,
      domain: "acme.de",
      url: "https://acme.de/block?pk_campaign=GoogleBusiness",
      title: "Acme",
      blockRankAbsolute: 4,
      rating: null,
      phone: null,
      cid: null,
    };
    const hasBlock = withOwnBlock && BLOCK_DAYS.includes(day);
    return {
      serpKeywordId: 7,
      date: date(day),
      items,
      features: hasBlock ? ["compare_sites"] : [],
      featureItems: hasBlock ? [blockEntry] : [],
      fetchedAt: new Date(`${date(day)}T04:00:00.000Z`),
    };
  });
}

async function measure(withOwnBlock: boolean) {
  mocks.rows = buildRows(withOwnBlock);
  const detail = (await getTrackedKeywordDetail(1, DOMAIN, "tk_1", FILTERS))!;
  const history = (await getTrackedKeywordHistory(
    1,
    DOMAIN,
    "tk_1",
    FILTERS.startDate,
    FILTERS.endDate,
  ))!;
  const [listed] = await buildTrackedKeywordDtos(1, DOMAIN, {
    sinceDate: "2026-01-01",
    pick: () => pickLatestTwo,
  });
  const ranks = mocks.rows.map((r) =>
    ownRankForDomain(toItems(r.items), DOMAIN),
  );
  return { detail, history, dto: listed!.dto, ranks };
}

describe("a block-only day changes no position value", () => {
  let plain: Awaited<ReturnType<typeof measure>>;
  let blocked: Awaited<ReturnType<typeof measure>>;

  beforeEach(async () => {
    plain = await measure(false);
    blocked = await measure(true);
  });

  it("is not vacuous: the variants differ in their block fields", () => {
    expect(plain.detail.compareSites.ownDays).toBe(0);
    expect(blocked.detail.compareSites.ownDays).toBe(10);
    expect(plain.detail.avgPosition).not.toBeNull();
    expect(plain.history.some((p) => p.avgRankRolling === null)).toBe(true);
    expect(plain.detail.avgPositionDelta).not.toBeNull();
  });

  it("detail", () => {
    for (const key of [
      "position",
      "change",
      "bestPosition",
      "bestPositionDate",
      "worstPosition",
      "worstPositionDate",
      "avgPosition",
      "avgPositionDelta",
    ] as const) {
      expect(blocked.detail[key], key).toEqual(plain.detail[key]);
    }
    expect(blocked.detail.position).toBeNull();
  });

  it("history", () => {
    const positions = (history: typeof plain.history) =>
      history.map((point) => ({
        date: point.date,
        exactRank: point.exactRank,
        avgRankRolling: point.avgRankRolling,
        bestRankRolling: point.bestRankRolling,
        worstRankRolling: point.worstRankRolling,
        rankRangeRolling: point.rankRangeRolling,
        serpMovement: point.serpMovement,
      }));
    expect(positions(blocked.history)).toEqual(positions(plain.history));
  });

  it("the rolling values really were computed for an organic window", async () => {
    mocks.rows = buildRows(true);
    const early = (await getTrackedKeywordHistory(
      1,
      DOMAIN,
      "tk_1",
      date(7),
      date(20),
    ))!;
    expect(early[0]?.avgRankRolling).not.toBeNull();
    expect(
      early.filter((p) => p.date >= date(8)).map((p) => p.avgRankRolling),
    ).toEqual(Array.from({ length: 13 }, () => null));
  });

  it("visibility", () => {
    const blockOnlyDay = toItems(buildRows(true).at(-1)!.items);
    expect(ownRankForDomain(blockOnlyDay, DOMAIN)).toBeNull();
    expect(meanVisibilityWeight(blocked.ranks)).toBe(
      meanVisibilityWeight(plain.ranks),
    );
  });

  it("alert input", () => {
    for (const key of [
      "position",
      "previousPosition",
      "change",
      "competitors",
      "rankingUrl",
      "rankingTitle",
      "rankingPage",
      "cannibalizationUrls",
    ] as const) {
      expect(blocked.dto[key], key).toEqual(plain.dto[key]);
    }
    expect(blocked.dto.rankingUrl).toBeNull();
  });
});

describe("the services deliver the similar-sites fields", () => {
  beforeEach(() => {
    mocks.rows = buildRows(true);
  });

  it("history points carry the three fields, lead-in days trimmed", async () => {
    const history = (await getTrackedKeywordHistory(
      1,
      DOMAIN,
      "tk_1",
      date(16),
      date(17),
    ))!;
    expect(
      history.map((p) => [
        p.date,
        p.compareSitesOnPage,
        p.compareSitesBlockPosition,
        p.compareSitesOwnPosition,
      ]),
    ).toEqual([
      [date(16), true, 4, 3],
      [date(17), false, null, null],
    ]);
  });

  it("detail counts the window rows only, not the comparison rows", async () => {
    const detail = (await getTrackedKeywordDetail(1, DOMAIN, "tk_1", {
      ...FILTERS,
      startDate: date(15),
      endDate: date(18),
    }))!;
    expect(detail.compareSites).toMatchObject({
      measuredDays: 4,
      onPageDays: 2,
      ownDays: 2,
    });
  });

  it("takes latest from the latest row even with an empty window", async () => {
    const detail = (await getTrackedKeywordDetail(1, DOMAIN, "tk_1", {
      ...FILTERS,
      startDate: "2020-01-01",
      endDate: "2020-01-31",
    }))!;
    expect(detail.compareSites).toEqual({
      measuredDays: 0,
      onPageDays: 0,
      ownDays: 0,
      latest: {
        blockPosition: 4,
        ownPosition: 3,
        url: "https://acme.de/block?pk_campaign=GoogleBusiness",
      },
    });
  });

  it("is all zero for a never-measured keyword", async () => {
    mocks.rows = [];
    const detail = (await getTrackedKeywordDetail(1, DOMAIN, "tk_1", FILTERS))!;
    expect(detail.compareSites).toEqual({
      measuredDays: 0,
      onPageDays: 0,
      ownDays: 0,
      latest: null,
    });
  });
});
