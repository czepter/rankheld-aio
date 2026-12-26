import { describe, expect, it } from "vitest";
import type { SerpGapReason } from "~~/shared/types/serp-rankings";
import { carryForwardRankings } from "../carry-forward";
import { buildDomainDaysWithGaps, type DayRanks } from "../domain-days";
import { buildSerpTrendWithGaps } from "../trend";

// RANKH-160: every day without figures says why, from the same data and the
// same rule that blanked it; a day with figures says nothing.

const DEPTH = 50;

type Measurement = {
  serpKeywordId: number;
  date: string;
  status: string;
  depthRequested: number;
  depthFetched: number | null;
  providerTaskId: string | null;
};

const measured = (
  serpKeywordId: number,
  date: string,
  status: string,
  depthFetched: number | null = DEPTH,
  providerTaskId: string | null = "task",
): Measurement => ({
  serpKeywordId,
  date,
  status,
  depthRequested: DEPTH,
  depthFetched,
  providerTaskId,
});

const listed = (
  serpKeywordId: number,
  date: string,
  rank: number | null,
  resultCount = DEPTH,
) => ({
  serpKeywordId,
  date,
  resultCount,
  seResultsCount: null,
  own: { rank, url: rank === null ? null : "https://own.de/" },
});

/** A day each kind leaves keyword 1 unknown on; keyword 2 is always known. */
function fixture() {
  const rows = [];
  const measurements: Measurement[] = [];
  const day = (date: string) => {
    rows.push(listed(2, date, 4));
    measurements.push(measured(2, date, "ok"));
  };

  day("2026-12-15"); // complete
  rows.push(listed(1, "2026-12-15", 7));
  measurements.push(measured(1, "2026-12-15", "ok"));

  day("2026-12-16"); // short list without the page, ending before Platz 30
  rows.push(listed(1, "2026-12-16", null, 20));
  measurements.push(measured(1, "2026-12-16", "partial", 20));

  day("2026-12-17"); // never posted
  measurements.push(measured(1, "2026-12-17", "failed", null, null));

  day("2026-12-18"); // posted, failed
  measurements.push(measured(1, "2026-12-18", "failed", null, "t-18"));

  day("2026-12-19"); // empty response
  measurements.push(measured(1, "2026-12-19", "empty", null));

  return { rows, measurements };
}

const reason = (
  kind: SerpGapReason["kind"],
  extra: Partial<SerpGapReason> = {},
): SerpGapReason => ({
  kind,
  count: 1,
  checkedDepth: null,
  measuredOn: null,
  of: "own",
  ...extra,
});

describe("the reasons of the project trend", () => {
  const { rows, measurements } = fixture();
  const { trend, gaps } = buildSerpTrendWithGaps({
    rows,
    measurements,
    measurementDepth: DEPTH,
  });
  const on = (date: string) =>
    gaps.find((day) => day.date === date)?.reasons ?? [];

  it("names a short list with the depth it was checked to", () => {
    expect(on("2026-12-16")).toEqual([
      reason("shortList", { checkedDepth: 20 }),
    ]);
  });

  it("tells a missed measurement from a failed one (0116)", () => {
    expect(on("2026-12-17")).toEqual([reason("missed")]);
    expect(on("2026-12-18")).toEqual([reason("failed")]);
  });

  it("names an empty response", () => {
    expect(on("2026-12-19")).toEqual([reason("empty")]);
  });

  it("gives no reason to a complete day and one to every day without figures", () => {
    expect(on("2026-12-15")).toEqual([]);
    for (const point of trend) {
      const blank = point.visibilityScore === null;
      expect(on(point.date).length > 0).toBe(blank);
    }
  });

  it("lists every reason of a day, each with its count", () => {
    const { gaps: mixed } = buildSerpTrendWithGaps({
      rows: [
        listed(1, "2026-12-20", null, 10),
        listed(2, "2026-12-20", null, 10),
        listed(3, "2026-12-20", null, 20),
      ],
      measurements: [
        measured(1, "2026-12-20", "partial", 10),
        measured(2, "2026-12-20", "partial", 10),
        measured(3, "2026-12-20", "partial", 20),
        measured(4, "2026-12-20", "failed", null, null),
        measured(5, "2026-12-20", "failed", null, "t"),
      ],
      measurementDepth: DEPTH,
    });

    expect(mixed).toEqual([
      {
        date: "2026-12-20",
        reasons: [
          reason("shortList", { checkedDepth: 10, count: 2 }),
          reason("shortList", { checkedDepth: 20 }),
          reason("missed"),
          reason("failed"),
        ],
      },
    ]);
  });

  it("names the day a carried measurement ran on", () => {
    // Keyword 1 is weekly: its failed run of the 14th stands for the 15th.
    const carried = carryForwardRankings({
      rows: [listed(2, "2026-12-15", 4)].map((row) => ({
        ...row,
        measuredOn: row.date,
      })),
      measurements: [
        measured(1, "2026-12-14", "failed", null, "t-14"),
        measured(2, "2026-12-15", "ok"),
      ].map((m) => ({ ...m, measuredOn: m.date })),
      units: [
        { id: 1, fetchFrequency: "medium" },
        { id: 2, fetchFrequency: "high" },
      ],
      frequencyChanges: [],
      startDate: "2026-12-15",
      endDate: "2026-12-15",
    });
    const { gaps: found } = buildSerpTrendWithGaps({
      ...carried,
      measurementDepth: DEPTH,
    });

    expect(found).toEqual([
      {
        date: "2026-12-15",
        reasons: [reason("failed", { measuredOn: "2026-12-14" })],
      },
    ]);
  });
});

describe("the reasons of a domain's days", () => {
  const domain = "own.de";
  const ranks = (
    serpKeywordId: number,
    date: string,
    rank: number | null | undefined,
    checkedDepth: number | null = DEPTH,
  ): DayRanks => ({
    serpKeywordId,
    date,
    ranks: new Map(rank === undefined ? [] : [[domain, rank]]),
    checkedDepth,
  });
  const build = (rows: DayRanks[], measurements: Measurement[]) =>
    buildDomainDaysWithGaps({
      rows,
      measurements,
      units: [
        { id: 1, fetchFrequency: "medium" },
        { id: 2, fetchFrequency: "high" },
      ],
      frequencyChanges: [],
      startDate: "2026-12-15",
      endDate: "2026-12-19",
      keywords: [
        { serpKeywordId: 1, volume: 100 },
        { serpKeywordId: 2, volume: 50 },
      ],
      domain,
    });

  it("gives each kind its reason and a complete day none", () => {
    const { days, gaps } = build(
      [
        ranks(1, "2026-12-15", 3),
        ranks(2, "2026-12-15", 5),
        ranks(1, "2026-12-16", undefined, 30),
        ranks(2, "2026-12-16", 5),
        ranks(2, "2026-12-17", 5),
        ranks(2, "2026-12-18", 5),
        ranks(2, "2026-12-19", 5),
      ],
      [
        measured(1, "2026-12-15", "ok"),
        measured(2, "2026-12-15", "ok"),
        measured(1, "2026-12-16", "partial", 30),
        measured(2, "2026-12-16", "ok"),
        measured(1, "2026-12-17", "failed", null, null),
        measured(2, "2026-12-17", "ok"),
        measured(1, "2026-12-18", "failed", null, "t"),
        measured(2, "2026-12-18", "ok"),
        measured(1, "2026-12-19", "empty", null),
        measured(2, "2026-12-19", "ok"),
      ],
    );

    expect(Object.fromEntries(gaps)).toEqual({
      "2026-12-16": [reason("shortList", { checkedDepth: 30 })],
      "2026-12-17": [reason("missed")],
      "2026-12-18": [reason("failed")],
      "2026-12-19": [reason("empty")],
    });
    for (const [date, day] of days) {
      expect(gaps.has(date)).toBe(day === null);
    }
  });

  it("carries a weekly keyword's short list onto the days it stands for", () => {
    const { days, gaps } = build(
      [
        ranks(1, "2026-12-14", undefined, 30),
        ranks(2, "2026-12-15", 5),
        ranks(2, "2026-12-16", 5),
      ],
      [
        measured(1, "2026-12-14", "partial", 30),
        measured(2, "2026-12-15", "ok"),
        measured(2, "2026-12-16", "ok"),
      ],
    );

    expect([...days.values()]).toEqual([null, null]);
    expect(Object.fromEntries(gaps)).toEqual({
      "2026-12-15": [
        reason("shortList", { checkedDepth: 30, measuredOn: "2026-12-14" }),
      ],
      "2026-12-16": [
        reason("shortList", { checkedDepth: 30, measuredOn: "2026-12-14" }),
      ],
    });
  });
});
