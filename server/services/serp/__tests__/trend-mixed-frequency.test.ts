/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  units: [] as { id: number; fetchFrequency: string }[],
  rows: [] as { serpKeywordId: number; date: string; items: unknown }[],
}));

const inRange = (from: string, to: string) =>
  mocks.rows.filter((row) => row.date >= from && row.date <= to);

vi.mock("#server/repositories/account-quota.repo", () => ({
  findSerpDepthByProjectIds: async () => new Map(),
}));
vi.mock("#server/db", () => ({ db: {} }));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listActiveSerpKeywordIdsByProject: vi.fn(async () =>
    mocks.units.map((unit) => ({ serpKeywordId: unit.id })),
  ),
}));
vi.mock("#server/repositories/serp-keyword-frequency-change.repo", () => ({
  listSince: vi.fn(async () => []),
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByIds: vi.fn(async () => mocks.units),
}));
vi.mock("#server/repositories/serp-own-position.repo", () => ({
  listRange: vi.fn(
    async (_ids: number[], domain: string, from: string, to: string) =>
      (await import("#server/test/own-position-rows")).withStoredOwn(
        inRange(from, to),
        domain,
      ),
  ),
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: vi.fn(async () => []),
}));

import { weeklyDistribution } from "~/utils/serp-section";
import { shiftIsoDay } from "~/utils/iso-day";
import { getProjectSerpTrend } from "../trend";

const DOMAIN = "example.com";
const hit = (rank: number) => [
  { rank, url: `https://example.com/p${rank}`, domain: DOMAIN, title: "t" },
];

const daysBetween = (from: string, to: string) => {
  const days: string[] = [];
  for (let day = from; day <= to; day = shiftIsoDay(day, 1)) days.push(day);
  return days;
};

/** 7 keywords measured daily, 2 once a month, like a real mixed project. */
function useMixedFrequencies() {
  mocks.units = [
    ...[1, 3, 5, 6, 7, 8, 9].map((id) => ({ id, fetchFrequency: "high" })),
    ...[2, 4].map((id) => ({ id, fetchFrequency: "low" })),
  ];
  mocks.rows = mocks.units.flatMap((unit) =>
    (unit.fetchFrequency === "high"
      ? daysBetween("2026-09-04", "2026-12-03")
      : ["2026-09-03", "2026-10-03", "2026-11-03"]
    ).map((date) => ({ serpKeywordId: unit.id, date, items: hit(unit.id) })),
  );
}

describe("SERP trend with mixed fetch frequencies", () => {
  it("draws every measured week, counting rarely measured keywords", async () => {
    useMixedFrequencies();

    const trend = await getProjectSerpTrend(
      1,
      DOMAIN,
      "2026-09-04",
      "2026-12-03",
    );

    const weeks = weeklyDistribution(trend);
    expect(weeks.filter((week) => !week.values).map((w) => w.week)).toEqual([]);
    expect(trend[0]!.date).toBe("2026-09-04");
    expect(trend.find((point) => point.date === "2026-10-20")).toMatchObject({
      trackedCount: 9,
      rankingCount: 9,
      top3: 3,
    });
  });
});
