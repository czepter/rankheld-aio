import { describe, expect, it } from "vitest";

import type { AuditRunDto } from "../../shared/types/audit";
import type { AuditLighthouseData } from "./audit-lighthouse";
import { germanT } from "../test/locale-t";
import {
  lighthouseTiles,
  measuredLine,
  measuredRun,
  measureProgress,
  scoreHistory,
  weakestPages,
} from "./onpage-lighthouse";

const averages = (performance: number, good: number) => ({
  performance,
  accessibility: 91,
  bestPractices: 78,
  seo: 92,
  lcp: 3.1,
  cls: 0.04,
  tbt: 410,
  fcp: 1,
  speedIndex: 2000,
  ttfb: 300,
  good,
  measured: 9,
});

const run = (
  cuid: string,
  createdAt: string,
  lighthouse: unknown,
): AuditRunDto =>
  ({
    cuid,
    createdAt,
    status: "completed",
    summary: lighthouse === undefined ? null : { lighthouse },
  }) as AuditRunDto;

const measured = (performance: number, good: number) => ({
  pending: 0,
  done: 18,
  failed: 2,
  averageScore: { mobile: performance, desktop: 84 },
  averages: {
    mobile: averages(performance, good),
    desktop: averages(84, 8),
  },
});

const latest = run("r2", "2026-12-18T05:00:00.000Z", measured(58, 4));
const before = run("r1", "2026-12-11T05:00:00.000Z", measured(52, 3));
const without = run("r3", "2026-12-20T05:00:00.000Z", undefined);

describe("measuredRun", () => {
  it("skips a newer run without scores", () => {
    expect(measuredRun([without, latest, before])?.cuid).toBe("r2");
    expect(measuredRun([without])).toBeNull();
    expect(measuredRun([])).toBeNull();
  });
});

describe("measuredLine", () => {
  it("counts pages, two measurements each", () => {
    expect(measuredLine(germanT, latest, "mobile")).toBe(
      "Audit vom 18.12. · 9 von 10 Seiten gemessen",
    );
  });

  it("says how far a run is while it measures", () => {
    const running = run("r4", "2026-12-19T05:00:00.000Z", {
      ...measured(58, 4),
      pending: 14,
      done: 6,
      failed: 0,
    });
    expect(measureProgress(running)).toEqual({ done: 6, total: 20 });
    expect(measuredLine(germanT, running, "mobile")).toBe(
      "Audit vom 19.12. · misst 6 von 20",
    );
  });

  it("names the run only, for one from before the averages", () => {
    const old = run("r0", "2026-11-27T05:00:00.000Z", {
      pending: 0,
      done: 18,
      failed: 0,
      averageScore: { mobile: 40, desktop: null },
    });
    expect(measuredLine(germanT, old, "mobile")).toBe("Audit vom 27.11.");
  });
});

describe("lighthouseTiles", () => {
  const tiles = lighthouseTiles(germanT, latest, [latest, before], "mobile");

  it("has the four categories and the vitals", () => {
    expect(tiles.map((tile) => `${tile.label} ${tile.value}`)).toEqual([
      "Leistung 58",
      "Barrierefreiheit 91",
      "Empfohlene Verfahren 78",
      "SEO 92",
      "Web Vitals (Labor) 4",
    ]);
  });

  it("compares with the run before and names the other device", () => {
    expect(tiles[0]).toMatchObject({
      change: "+6",
      note: "Desktop 84",
      rating: "needs-improvement",
    });
    expect(tiles[4]).toMatchObject({
      change: "+1",
      unit: "von 9",
      note: "Seiten gut",
    });
    expect(
      lighthouseTiles(germanT, latest, [latest, before], "desktop")[0],
    ).toMatchObject({ value: "84", note: "Mobil 58" });
  });

  it("shows a dash, never 0, without the value", () => {
    const old = run("r0", "2026-11-27T05:00:00.000Z", {
      pending: 0,
      done: 2,
      failed: 0,
      averageScore: { mobile: 40, desktop: null },
    });
    const bare = lighthouseTiles(germanT, old, [old], "mobile");
    expect(bare.map((tile) => tile.value)).toEqual(["40", "–", "–", "–", "–"]);
    expect(bare[0]).toMatchObject({ change: null, note: "Desktop –" });
  });
});

const page = (url: string, score: number | null) => ({
  auditPageId: 1,
  url,
  reason: "start" as const,
  pattern: null,
  mobile: {
    status: score === null ? "failed" : "done",
    scores: score === null ? null : { performance: score },
  },
  desktop: null,
});

describe("weakestPages", () => {
  const data = {
    pages: [
      page("https://example.com/a", 90),
      page("https://example.com/b?x=1", 42),
      page("https://example.com/c", null),
      page("https://example.com/d", 55),
      page("https://example.com/e", 71),
    ],
  } as unknown as AuditLighthouseData;

  it("lists the lowest scores and counts the measured pages", () => {
    const { rows, total } = weakestPages(data, "mobile", "performance");
    expect(rows.map((row) => `${row.path} ${row.score}`)).toEqual([
      "/b?x=1 42",
      "/d 55",
      "/e 71",
    ]);
    expect(total).toBe(4);
  });

  it("is empty for a device without measurements", () => {
    expect(weakestPages(data, "desktop", "performance")).toEqual({
      rows: [],
      total: 0,
    });
  });
});

describe("scoreHistory", () => {
  it("draws a line per device, oldest run first", () => {
    const chart = scoreHistory(
      germanT,
      [without, latest, before],
      "performance",
    )!;
    expect(chart.title).toBe("Leistung je Lauf");
    expect(chart.runs.map((one) => one.label)).toEqual(["11.12.", "18.12."]);
    expect(chart.series.map((line) => line.values)).toEqual([
      [52, 58],
      [84, 84],
    ]);
  });

  it("is null when no run has the value", () => {
    expect(scoreHistory(germanT, [without], "seo")).toBeNull();
  });
});
