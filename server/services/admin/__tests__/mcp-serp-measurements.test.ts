/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireProjectAccess: vi.fn(async () => ({
    id: 1,
    rootUrl: "https://www.example.com/",
  })),
  listByProject: vi.fn(),
  listByUnitsInRange: vi.fn(),
  listUnitDatesInRange: vi.fn(),
  listDateItemsBySerpKeywordIdsInRange: vi.fn(),
  findByIds: vi.fn(),
  listSince: vi.fn(async () => [] as unknown[]),
}));

vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: mocks.requireProjectAccess,
}));
vi.mock("#server/repositories/tracked-keyword.repo", () => ({
  listByProject: mocks.listByProject,
}));
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  listByUnitsInRange: mocks.listByUnitsInRange,
}));
vi.mock("#server/repositories/serp-ranking.repo", () => ({
  listUnitDatesInRange: mocks.listUnitDatesInRange,
}));
// The stored rows of the test are given with their items; the repository
// returns them as positions of the domain it is asked for.
vi.mock("#server/repositories/serp-own-position.repo", () => ({
  listRange: async (ids: number[], domain: string, from: string, to: string) =>
    (await import("#server/test/own-position-rows")).withStoredOwn(
      await mocks.listDateItemsBySerpKeywordIdsInRange(ids, from, to),
      domain,
    ),
}));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  findByIds: mocks.findByIds,
}));
vi.mock("#server/repositories/serp-keyword-frequency-change.repo", () => ({
  listSince: mocks.listSince,
}));

import {
  diagnoseSerpChangeForMcp,
  inspectSerpMeasurementsForMcp,
  serpHealthForMcp,
} from "../mcp-serp-measurements";

const hit = (rank: number) => [
  {
    rank,
    url: `https://example.com/${rank}`,
    domain: "example.com",
    title: "t",
  },
];
const miss = [
  { rank: 1, url: "https://other.com", domain: "other.com", title: "o" },
];

function row(
  date: string,
  status: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    id: 1,
    serpKeywordId: 5,
    date,
    status,
    depthRequested: 50,
    depthFetched: status === "ok" ? 50 : status === "partial" ? 20 : 0,
    pagesRequested: 5,
    pagesOk: status === "ok" ? 5 : 2,
    failedPages: status === "partial" ? [3] : [],
    provider: "dataforseo",
    providerTaskId: status === "failed" ? null : `task-${date}`,
    errorCode:
      status === "ok" ? null : status === "partial" ? "timeout" : "unknown",
    errorMessage: null,
    retryCount: 0,
    startedAt: new Date(`${date}T04:00:00Z`),
    finishedAt: new Date(`${date}T04:05:00Z`),
    serpFeatures: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireProjectAccess.mockResolvedValue({
    id: 1,
    rootUrl: "https://www.example.com/",
  });
  mocks.listByProject.mockResolvedValue([
    { serpKeywordId: 5, keyword: "babybauch shooting jena", active: true },
    { serpKeywordId: 6, keyword: "andere", active: true },
  ]);
  mocks.listByUnitsInRange.mockResolvedValue([]);
  mocks.listUnitDatesInRange.mockResolvedValue([]);
  mocks.listSince.mockResolvedValue([]);
  mocks.listDateItemsBySerpKeywordIdsInRange.mockResolvedValue([]);
  mocks.findByIds.mockResolvedValue([
    { id: 5, fetchFrequency: "high" },
    { id: 6, fetchFrequency: "high" },
  ]);
});

describe("inspectSerpMeasurementsForMcp", () => {
  it("derives the own position per project domain and sorts newest first", async () => {
    mocks.listByUnitsInRange.mockResolvedValue([
      row("2026-10-01", "ok"),
      row("2026-10-02", "partial"),
    ]);
    mocks.listDateItemsBySerpKeywordIdsInRange.mockResolvedValue([
      { serpKeywordId: 5, date: "2026-10-01", items: hit(32) },
      { serpKeywordId: 5, date: "2026-10-02", items: miss },
    ]);

    const out = await inspectSerpMeasurementsForMcp({
      projectCuid: "p1",
      from: "2026-10-01",
      to: "2026-10-07",
      limit: 100,
    });

    expect(out.domain).toBe("example.com");
    expect(out.measurements.map((m) => m.date)).toEqual([
      "2026-10-02",
      "2026-10-01",
    ]);
    expect(out.measurements[0]).toMatchObject({
      status: "partial",
      position: null,
      failed_pages: [3],
      depth_fetched: 20,
      keyword: "babybauch shooting jena",
    });
    expect(out.measurements[1]).toMatchObject({
      status: "ok",
      position: 32,
      found_url: "https://example.com/32",
    });
  });

  it("reports ranking rows without diagnostics as unknown_legacy", async () => {
    mocks.listUnitDatesInRange.mockResolvedValue([
      { serpKeywordId: 5, date: "2026-08-01" },
    ]);
    mocks.listDateItemsBySerpKeywordIdsInRange.mockResolvedValue([
      { serpKeywordId: 5, date: "2026-08-01", items: hit(9) },
    ]);

    const out = await inspectSerpMeasurementsForMcp({
      projectCuid: "p1",
      from: "2026-08-01",
      to: "2026-08-02",
      limit: 100,
    });

    expect(out.measurements).toEqual([
      expect.objectContaining({
        status: "unknown_legacy",
        depth_fetched: null,
        position: 9,
      }),
    ]);
  });

  it("filters by status and honours the limit", async () => {
    mocks.listByUnitsInRange.mockResolvedValue([
      row("2026-10-01", "ok"),
      row("2026-10-02", "failed"),
      row("2026-10-03", "failed"),
    ]);

    const out = await inspectSerpMeasurementsForMcp({
      projectCuid: "p1",
      from: "2026-10-01",
      to: "2026-10-07",
      statuses: ["failed"],
      limit: 1,
    });

    expect(out.total).toBe(2);
    expect(out.measurements).toHaveLength(1);
    expect(out.measurements[0]!.date).toBe("2026-10-03");
  });

  it("refuses a unit the project does not track", async () => {
    await expect(
      inspectSerpMeasurementsForMcp({
        projectCuid: "p1",
        serpKeywordId: 999,
        from: "2026-10-01",
        to: "2026-10-07",
        limit: 10,
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("diagnoseSerpChangeForMcp", () => {
  it("answers measurement_issue for a known failure day", async () => {
    mocks.listByUnitsInRange.mockResolvedValue([
      row("2026-10-01", "ok"),
      row("2026-10-02", "ok"),
      row("2026-10-03", "partial"),
      row("2026-10-04", "ok"),
      row("2026-10-05", "ok"),
    ]);
    mocks.listDateItemsBySerpKeywordIdsInRange.mockResolvedValue([
      { serpKeywordId: 5, date: "2026-10-01", items: hit(32) },
      { serpKeywordId: 5, date: "2026-10-02", items: hit(31) },
      { serpKeywordId: 5, date: "2026-10-03", items: miss },
      { serpKeywordId: 5, date: "2026-10-04", items: hit(32) },
      { serpKeywordId: 5, date: "2026-10-05", items: hit(33) },
    ]);

    const out = await diagnoseSerpChangeForMcp({
      projectCuid: "p1",
      serpKeywordId: 5,
      from: "2026-09-20",
      to: "2026-10-07",
    });

    expect(out).toMatchObject({
      keyword: "babybauch shooting jena",
      window: { from: "2026-09-20", to: "2026-10-07" },
      verdict: "measurement_issue",
      measurements: { ok: 4, partial: 1, failed: 0, empty: 0 },
    });
    expect(out.timeline).toContainEqual({
      date: "2026-10-03",
      status: "partial",
      position: null,
      depth_fetched: 20,
      depth_requested: 50,
      error_code: "timeout",
    });
    expect(out.valid_position_series).toHaveLength(4);
  });

  it("answers serp_movement for stable ok measurements that swing", async () => {
    mocks.listByUnitsInRange.mockResolvedValue(
      ["01", "02", "03", "04"].map((d) => row(`2026-10-${d}`, "ok")),
    );
    mocks.listDateItemsBySerpKeywordIdsInRange.mockResolvedValue([
      { serpKeywordId: 5, date: "2026-10-01", items: hit(12) },
      { serpKeywordId: 5, date: "2026-10-02", items: hit(13) },
      { serpKeywordId: 5, date: "2026-10-03", items: hit(30) },
      { serpKeywordId: 5, date: "2026-10-04", items: hit(31) },
    ]);

    const out = await diagnoseSerpChangeForMcp({
      projectCuid: "p1",
      serpKeywordId: 5,
      from: "2026-10-01",
      to: "2026-10-07",
    });
    expect(out.verdict).toBe("serp_movement");
  });
});

describe("serpHealthForMcp", () => {
  it("aggregates per day: shares, top error code, mean depth, units without measurement", async () => {
    mocks.listByUnitsInRange.mockResolvedValue([
      row("2026-10-05", "ok", { serpKeywordId: 5 }),
      row("2026-10-05", "partial", { serpKeywordId: 6 }),
      row("2026-10-06", "failed", { serpKeywordId: 5, errorCode: "timeout" }),
      row("2026-10-06", "failed", { serpKeywordId: 6, errorCode: "timeout" }),
    ]);

    const out = await serpHealthForMcp({
      projectCuid: "p1",
      from: "2026-10-05",
      to: "2026-10-07",
    });

    expect(out.units).toBe(2);
    const [d5, d6, d7] = out.days as {
      date: string;
      measurements: number;
      ok: number;
      partial: number;
      failed: number;
      share: { ok: number | null; partial: number | null };
      top_error_code: string | null;
      avg_depth_fetched: number | null;
      units_without_measurement: number;
    }[];
    expect(d5).toMatchObject({
      measurements: 2,
      ok: 1,
      partial: 1,
      share: { ok: 0.5, partial: 0.5 },
      top_error_code: "timeout",
      avg_depth_fetched: 35,
      units_without_measurement: 0,
    });
    expect(d6).toMatchObject({
      failed: 2,
      top_error_code: "timeout",
      avg_depth_fetched: 0,
    });
    // 10-07: both high-frequency units have no row at all
    expect(d7).toMatchObject({
      measurements: 0,
      share: { ok: null },
      units_without_measurement: 2,
    });
  });

  it("does not count a weekly unit as missing six days out of seven", async () => {
    mocks.findByIds.mockResolvedValue([
      { id: 5, fetchFrequency: "medium" },
      { id: 6, fetchFrequency: "medium" },
    ]);
    mocks.listByUnitsInRange.mockResolvedValue([
      row("2026-10-01", "ok", { serpKeywordId: 5 }),
      row("2026-10-01", "ok", { serpKeywordId: 6 }),
    ]);

    const out = await serpHealthForMcp({
      projectCuid: "p1",
      from: "2026-10-01",
      to: "2026-10-09",
    });

    const missing = (
      out.days as { date: string; units_without_measurement: number }[]
    ).map((d) => [d.date, d.units_without_measurement] as const);
    // due again on 10-08 (7 days after 10-01), not before
    expect(missing.filter(([, n]) => n > 0)).toEqual([
      ["2026-10-08", 2],
      ["2026-10-09", 2],
    ]);
  });

  it("does not count a weekly run that came the day after", async () => {
    mocks.findByIds.mockResolvedValue([
      { id: 5, fetchFrequency: "medium" },
      { id: 6, fetchFrequency: "medium" },
    ]);
    mocks.listByUnitsInRange.mockResolvedValue([
      row("2026-10-01", "ok", { serpKeywordId: 5 }),
      row("2026-10-01", "ok", { serpKeywordId: 6 }),
      row("2026-10-09", "ok", { serpKeywordId: 6 }),
    ]);

    const missing = async (to: string) =>
      (
        (await serpHealthForMcp({ projectCuid: "p1", from: "2026-10-01", to }))
          .days as { date: string; units_without_measurement: number }[]
      )
        .filter((d) => d.units_without_measurement > 0)
        .map((d) => [d.date, d.units_without_measurement] as const);

    expect(await missing("2026-10-09")).toEqual([
      ["2026-10-08", 1],
      ["2026-10-09", 1],
    ]);
    // the day after lies outside the window: 10-08 cannot be judged yet
    expect(await missing("2026-10-08")).toEqual([]);
  });

  it("counts missing days by the cadence of the day, not today's", async () => {
    mocks.findByIds.mockResolvedValue([
      { id: 5, fetchFrequency: "high" },
      { id: 6, fetchFrequency: "high" },
    ]);
    mocks.listByUnitsInRange.mockResolvedValue([
      row("2026-10-01", "ok", { serpKeywordId: 5 }),
      row("2026-10-01", "ok", { serpKeywordId: 6 }),
    ]);
    mocks.listSince.mockResolvedValue(
      [5, 6].map((serpKeywordId) => ({
        serpKeywordId,
        previousFrequency: "medium",
        changedAt: new Date("2026-10-05T18:45:00Z"),
      })),
    );

    const out = await serpHealthForMcp({
      projectCuid: "p1",
      from: "2026-10-01",
      to: "2026-10-07",
    });

    const missing = (
      out.days as { date: string; units_without_measurement: number }[]
    ).map((d) => [d.date, d.units_without_measurement] as const);
    expect(missing.filter(([, n]) => n > 0)).toEqual([
      ["2026-10-06", 2],
      ["2026-10-07", 2],
    ]);
    expect(mocks.listSince).toHaveBeenCalledWith([5, 6], "2026-10-01");
  });

  it("does not count the days before the tracking became active as missing", async () => {
    // reactivated during 2026-10-06: the 04:00 run of that day did not know it
    mocks.listByProject.mockResolvedValue([
      {
        serpKeywordId: 5,
        keyword: "babybauch shooting jena",
        active: true,
        activatedAt: new Date("2026-10-06T15:30:00Z"),
      },
      {
        serpKeywordId: 6,
        keyword: "andere",
        active: true,
        activatedAt: new Date("2026-09-01T00:00:00Z"),
      },
    ]);

    const out = await serpHealthForMcp({
      projectCuid: "p1",
      from: "2026-10-05",
      to: "2026-10-08",
    });

    const missing = (
      out.days as { date: string; units_without_measurement: number }[]
    ).map((d) => [d.date, d.units_without_measurement] as const);
    expect(missing).toEqual([
      ["2026-10-05", 1], // only unit 6, unit 5 was paused
      ["2026-10-06", 1], // the reactivation day itself does not count
      ["2026-10-07", 2],
      ["2026-10-08", 2],
    ]);
  });

  it("returns no days for a project without active keywords", async () => {
    mocks.listByProject.mockResolvedValue([]);
    const out = await serpHealthForMcp({
      projectCuid: "p1",
      from: "2026-10-01",
      to: "2026-10-02",
    });
    expect(out).toEqual({ domain: "example.com", units: 0, days: [] });
  });
});
