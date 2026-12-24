import { beforeEach, describe, expect, it, vi } from "vitest";

import type { TrackedKeywordRow } from "#server/repositories/tracked-keyword.repo";
import {
  listTrackedKeywordDtos,
  pickLatestTwo,
  type RankingRow,
} from "#server/services/serp/list";
import { withStoredOwn } from "#server/test/own-position-rows";

// The listing (and with it the UI delta "+3 since the last measurement") must
// not change when the alert run gets its own pair selection. A measurement is
// the stored result of a unit for one day, one ranking row here.

const db = vi.hoisted(() => ({
  rankings: [] as Record<string, unknown>[],
  trackings: [] as Record<string, unknown>[],
}));

vi.mock("#server/repositories/account-quota.repo", () => ({
  findSerpDepthByProjectIds: async () => new Map(),
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listByProjectOrderedByCreatedAtDesc: async () => db.trackings,
}));
vi.mock("#server/repositories/serp-ranking.repo", () => ({
  recentRankingsLowerBound: () => "2026-08-12",
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: vi.fn(async () => []),
}));
vi.mock("#server/repositories/serp-own-position.repo", () => ({
  listSummariesSince: async (_ids: number[], domain: string, since: string) =>
    withStoredOwn(
      db.rankings
        .filter((r) => (r.date as string) >= since)
        .sort((a, b) => (b.date as string).localeCompare(a.date as string)),
      domain,
    ),
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByIds: async (ids: number[]) =>
    ids.map((id) => ({
      id,
      keyword: `kw ${id}`,
      normalizedKeyword: `kw ${id}`,
      device: "desktop",
      locationCode: 2276,
      languageCode: "de",
    })),
  findVolumesByNormalizedKeywords: async () => [],
}));
vi.mock("#server/repositories/dataforseo-location.repo", () => ({
  listByCodes: async (codes: number[]) =>
    codes.map((locationCode) => ({
      locationCode,
      locationName: "Jena,Thuringia,Germany",
    })),
}));
vi.mock("#server/repositories/tracked-competitor.repo", () => ({
  listByProject: async () => [],
}));
vi.mock("#server/repositories/tracked-keyword-group.repo", () => ({
  listByProject: async () => [],
  listRulesByGroupIds: async () => [],
}));
vi.mock("#server/repositories/page.repo", () => ({
  listByProjectId: async () => [],
}));

/** The reduction list.ts used before the pair selection became exchangeable. */
function previousLoop(rows: readonly RankingRow[]) {
  const latest = new Map<
    number,
    { current: RankingRow | null; previous: RankingRow | null }
  >();
  for (const row of rows) {
    const entry = latest.get(row.serpKeywordId) ?? {
      current: null,
      previous: null,
    };
    if (!entry.current) entry.current = row;
    else if (!entry.previous) entry.previous = row;
    latest.set(row.serpKeywordId, entry);
  }
  return latest;
}

const ranking = (serpKeywordId: number, date: string, ownRank: number | null) =>
  ({
    serpKeywordId,
    date,
    items:
      ownRank === null
        ? [{ rank: 1, url: "https://x.de/", domain: "x.de", title: "x" }]
        : [
            { rank: 1, url: "https://x.de/", domain: "x.de", title: "x" },
            {
              rank: ownRank,
              url: "https://meinshop.de/p",
              domain: "meinshop.de",
              title: "p",
            },
          ],
    features: [],
    fetchedAt: new Date(`${date}T04:00:00.000Z`),
    coverage: { complete: true, checkedDepth: null },
  }) as unknown as RankingRow;

const tracking = (id: number, serpKeywordId: number) =>
  ({
    id,
    cuid: `tk_${id}`,
    projectId: 1,
    serpKeywordId,
    keyword: `kw ${serpKeywordId}`,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    normalizedKeyword: `kw ${serpKeywordId}`,
    source: "manual",
    targetPageId: null,
    targetPageUrl: null,
    groupId: null,
    active: true,
    fetchFrequency: "medium",
    activatedAt: new Date("2026-01-01T00:00:00.000Z"),
    alertEvaluatedThrough: null,
  }) as unknown as TrackedKeywordRow;

beforeEach(() => {
  db.rankings = [];
  db.trackings = [];
});

describe("pickLatestTwo", () => {
  it("picks the same pair as the previous loop for every unit", () => {
    const rows = [
      ranking(1, "2026-11-10", 3),
      ranking(2, "2026-11-10", 9),
      ranking(1, "2026-11-09", 4),
      ranking(3, "2026-11-03", null),
      ranking(1, "2026-11-08", 5),
      ranking(2, "2026-11-02", 30),
    ];
    const stored = withStoredOwn(
      rows as unknown as (RankingRow & { items: unknown })[],
      "meinshop.de",
    ) as unknown as RankingRow[];
    const expected = previousLoop(stored);
    for (const unit of [1, 2, 3, 4]) {
      const ofUnit = stored.filter((r) => r.serpKeywordId === unit);
      expect(pickLatestTwo(ofUnit, tracking(unit, unit))).toEqual(
        expected.get(unit) ?? { current: null, previous: null },
      );
    }
  });
});

describe("listTrackedKeywordDtos", () => {
  it("still derives position and change from the two newest measured days, whatever their age", () => {
    db.trackings = [tracking(1, 11), tracking(2, 12), tracking(3, 13)];
    db.rankings = [
      // weekly unit: the pair stays (Nov 2, Oct 25) until the next measurement
      ranking(11, "2026-11-02", 25),
      ranking(11, "2026-10-25", 12),
      ranking(12, "2026-11-10", 8),
      // not measured yet
    ];

    return listTrackedKeywordDtos(1, "meinshop.de").then((dtos) => {
      expect(
        dtos.map((d) => ({
          id: d.id,
          position: d.position,
          previousPosition: d.previousPosition,
          change: d.change,
          pending: d.pending,
          lastMeasuredAt: d.lastMeasuredAt,
        })),
      ).toEqual([
        {
          id: "tk_1",
          position: 25,
          previousPosition: 12,
          change: -13,
          pending: false,
          lastMeasuredAt: "2026-11-02T04:00:00.000Z",
        },
        {
          id: "tk_2",
          position: 8,
          previousPosition: null,
          change: null,
          pending: false,
          lastMeasuredAt: "2026-11-10T04:00:00.000Z",
        },
        {
          id: "tk_3",
          position: null,
          previousPosition: null,
          change: null,
          pending: true,
          lastMeasuredAt: null,
        },
      ]);
    });
  });

  it("names the measured day position and change come from", async () => {
    db.trackings = [tracking(1, 11), tracking(2, 12)];
    db.rankings = [
      ranking(11, "2026-11-02", 25),
      ranking(11, "2026-10-25", 12),
    ];
    const dtos = await listTrackedKeywordDtos(1, "meinshop.de");
    expect(dtos.map((dto) => dto.measuredOn)).toEqual(["2026-11-02", null]);
  });

  it("returns DTOs only, without the tracking rows the alert run needs", async () => {
    db.trackings = [tracking(1, 11)];
    const [dto] = await listTrackedKeywordDtos(1, "meinshop.de");
    expect(dto).not.toHaveProperty("tracked");
    expect(dto).toHaveProperty("id", "tk_1");
  });
});
