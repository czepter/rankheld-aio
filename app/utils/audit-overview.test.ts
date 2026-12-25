import { describe, expect, it } from "vitest";

import type { AuditRunDto, AuditRunProfile } from "../../shared/types/audit";
import type { LighthouseRunAverages } from "../../shared/types/lighthouse";
import type { AuditLighthouseData, AuditMeasurement } from "./audit-lighthouse";
import {
  DASH,
  contentRows,
  contentTotal,
  depthCounts,
  historyCharts,
  historyRuns,
  historyTable,
  lighthouseRatingRows,
  lighthouseState,
  overviewFigures,
  overviewTiles,
  awaitsPlanning,
  deviceCounts,
  lastMeasured,
  performanceScore,
  previousRun,
  previousWith,
  rateMetric,
  scoreTicks,
  responseRows,
  statusRows,
  tileLink,
  topChecks,
  vitalsRatingRows,
} from "./audit-overview";

const t = (key: string, params?: Record<string, string | number>) =>
  params ? `${key} ${JSON.stringify(params)}` : key;

const averages = (
  values: Partial<LighthouseRunAverages> = {},
): LighthouseRunAverages => ({
  performance: 58,
  accessibility: 91,
  bestPractices: 78,
  seo: 92,
  lcp: 3.1,
  cls: 0.04,
  tbt: 410,
  fcp: 1.2,
  speedIndex: 2000,
  ttfb: 300,
  good: 4,
  measured: 9,
  ...values,
});

const profile = (values: Partial<AuditRunProfile> = {}): AuditRunProfile => ({
  content: {
    thin: 12,
    missingAlt: 7,
    noindex: 3,
    missingTitle: 0,
    missingDescription: 5,
  },
  speed: {
    responseBuckets: {
      under200: 38,
      under500: 33,
      under1000: 8,
      atLeast1000: 2,
    },
    slow: 2,
    slowMs: 1000,
    avgBytes: 86_016,
  },
  structure: {
    depth: { d0: 1, d1: 14, d2: 41, d3: 26, d4: 6, d5plus: 2 },
    orphans: 4,
    inSitemap: 71,
    sitemapCompared: 90,
  },
  ...values,
});

const run = (cuid: string, values: Partial<AuditRunDto> = {}): AuditRunDto => ({
  cuid,
  status: "completed",
  stopReason: "finished",
  trigger: "manual",
  options: {
    startUrl: "https://example.com/",
    maxPages: 100,
    lighthouse: "auto",
    renderJavascript: true,
    excludePaths: [],
  },
  startUrl: "https://example.com/",
  createdAt: "2026-12-11T05:25:00.000Z",
  startedAt: null,
  finishedAt: null,
  cancelRequestedAt: null,
  pagesCrawled: 90,
  pagesFailed: 0,
  urlsSkippedRobots: 2,
  urlsSkippedExcluded: 0,
  urlsDropped: 0,
  frontierRemaining: 0,
  renderedPages: 0,
  isComplete: true,
  blockReason: null,
  errorMessage: null,
  prunedAt: null,
  summary: {
    pages: 90,
    pagesFailed: 0,
    byResult: {},
    byStatusClass: { "2xx": 81, "3xx": 6, "4xx": 3, "5xx": 0 },
    maxClickDepth: 5,
    renderedPages: 0,
    durationMs: 1000,
    avgResponseTimeMs: 240,
    findings: {
      total: 30,
      bySeverity: { critical: 0, warning: 2, info: 28 },
      byCheck: { "title-long": 9, "meta-short": 6, "h1-missing": 6, a: 1 },
    },
    comparison: {
      previousRun: "r0",
      previousStartedAt: null,
      previousPages: 89,
      previousBySeverity: { critical: 0, warning: 3, info: 30 },
      totals: { new: 2, open: 28, fixed: 4, notRechecked: 0 },
      byCheck: {},
    },
    lighthouse: {
      pending: 0,
      done: 9,
      failed: 1,
      averageScore: { mobile: 58, desktop: 84 },
      averages: {
        mobile: averages(),
        desktop: averages({ performance: 84, good: 8 }),
      },
    },
    profile: profile(),
  },
  ...values,
});

const older = run("r0", {
  createdAt: "2026-12-04T05:00:00.000Z",
  pagesCrawled: 89,
  summary: {
    ...run("x").summary!,
    avgResponseTimeMs: 262,
    findings: {
      total: 33,
      bySeverity: { critical: 0, warning: 3, info: 30 },
      byCheck: {},
    },
    lighthouse: {
      pending: 0,
      done: 10,
      failed: 0,
      averageScore: { mobile: 52, desktop: 81 },
      averages: {
        mobile: averages({ performance: 52, good: 3, measured: 10 }),
        desktop: averages({ performance: 81, good: 8, measured: 10 }),
      },
    },
    profile: profile({
      speed: { ...profile().speed, slow: 4 },
      content: {
        thin: 14,
        missingAlt: 9,
        noindex: 3,
        missingTitle: 1,
        missingDescription: 6,
      },
    }),
  },
});

const oldest = run("r-1", {
  createdAt: "2026-11-27T05:00:00.000Z",
  summary: {
    ...run("x").summary!,
    lighthouse: undefined,
    profile: undefined,
  },
});

const runs = [run("r1"), older, oldest];

describe("previousRun", () => {
  it("takes the next older completed run", () => {
    expect(previousRun(runs, runs[0]!)?.cuid).toBe("r0");
    expect(previousRun(runs, oldest)).toBeNull();
    const failed = { ...older, status: "failed" as const };
    expect(previousRun([runs[0]!, failed, oldest], runs[0]!)?.cuid).toBe("r-1");
  });
});

describe("previousWith", () => {
  const noLighthouse = (cuid: string, createdAt: string) =>
    run(cuid, {
      createdAt,
      summary: { ...run("x").summary!, lighthouse: undefined },
    });
  const score = (other: AuditRunDto) => performanceScore(other, "mobile");

  it("skips a run that lacks the value and takes the next one", () => {
    const between = noLighthouse("b", "2026-12-08T05:00:00.000Z");
    const list = [run("n"), between, older];
    expect(previousWith(list, list[0]!, score)?.cuid).toBe("r0");
    expect(previousRun(list, list[0]!)?.cuid).toBe("b");
    expect(previousWith([run("n"), between], list[0]!, score)).toBeNull();
  });

  it("compares the Lighthouse tiles with the run that has Lighthouse", () => {
    const between = noLighthouse("b", "2026-12-08T05:00:00.000Z");
    const list = [runs[0]!, between, older];
    const tiles = overviewTiles(t, list[0]!, list);
    expect(tiles.find((one) => one.key === "lighthouse")?.change).toBe("+6");
    expect(tiles.find((one) => one.key === "cwv")?.change).toBe("+1");
  });

  it("measures the findings against the run the comparison names", () => {
    const current = run("n", {
      summary: {
        ...run("x").summary!,
        findings: {
          total: 30,
          bySeverity: { critical: 0, warning: 2, info: 28 },
          byCheck: {},
        },
        comparison: {
          previousRun: "gone",
          previousStartedAt: "2026-12-01T05:00:00.000Z",
          totals: { new: 1, fixed: 1 },
          byCheck: {},
          previousBySeverity: { critical: 0, warning: 4, info: 28 },
        } as never,
      },
    });
    const list = [current, runs[1]!];
    const tile = overviewTiles(t, current, list).find(
      (one) => one.key === "findings",
    );
    /* The previous run is gone from the list; the server's baseline counts. */
    expect(tile?.change).toBe("−2");
    expect(tile?.tone).toBe("better");
  });

  it("shows no change at all for a run that was cancelled (RANKH-155)", () => {
    const cancelled = run("c", {
      status: "cancelled",
      summary: {
        ...run("x").summary!,
        findings: {
          total: 2,
          bySeverity: { critical: 0, warning: 1, info: 1 },
          byCheck: {},
        },
        comparison: undefined,
      },
    });
    const list = [cancelled, ...runs];
    const tiles = overviewTiles(t, cancelled, list);
    expect(tiles.every((tile) => tile.change === null)).toBe(true);
    const figures = overviewFigures(t, "findings", cancelled, list, {
      device: "mobile",
      monitoring: null,
      measured: null,
    });
    expect(figures.find((f) => f.key === "fixed")?.value).toBe(DASH);
  });

  it("measures the findings tile where both runs looked", () => {
    const current = run("n", {
      summary: {
        ...run("x").summary!,
        findings: {
          total: 30,
          bySeverity: { critical: 0, warning: 2, info: 28 },
          byCheck: {},
        },
        comparison: {
          previousRun: "gone",
          previousStartedAt: "2026-12-01T05:00:00.000Z",
          totals: { new: 1, fixed: 1 },
          byCheck: {},
          previousBySeverity: { critical: 5, warning: 4, info: 28 },
          changeBySeverity: { critical: -1, warning: 0, info: 0 },
        } as never,
      },
    });
    const tile = overviewTiles(t, current, [current]).find(
      (one) => one.key === "findings",
    );
    expect(tile?.change).toBe("−1");
  });

  it("skips a previous run that was never judged for the findings tile", () => {
    const unjudged = run("u", {
      createdAt: "2026-12-08T05:00:00.000Z",
      summary: {
        ...run("x").summary!,
        findings: undefined,
        comparison: undefined,
      },
    });
    const current = run("n", {
      summary: { ...run("x").summary!, comparison: undefined },
    });
    const list = [current, unjudged, older];
    const tile = overviewTiles(t, current, list).find(
      (one) => one.key === "findings",
    );
    expect(tile?.change).toBe("−3");
  });
});

describe("lighthouse planning window", () => {
  const finished = "2026-12-14T10:00:00.000Z";
  const planned = (values: Partial<AuditRunDto> = {}) =>
    run("p", {
      finishedAt: finished,
      summary: { ...run("x").summary!, lighthouse: undefined },
      ...values,
    });
  const at = (seconds: number) => Date.parse(finished) + seconds * 1000;

  it("treats a finished run that waits for planning as measuring", () => {
    expect(lighthouseState(planned(), { now: at(5) })).toBe("measuring");
    expect(awaitsPlanning(planned(), { now: at(5) })).toBe(true);
  });

  it("gives up after the window, or when nothing can measure", () => {
    expect(lighthouseState(planned(), { now: at(61) })).toBe("off");
    expect(lighthouseState(planned(), { now: at(5), canMeasure: false })).toBe(
      "off",
    );
  });

  it("is off for a run that never asked for Lighthouse", () => {
    const off = planned({
      options: { ...run("x").options, lighthouse: "off" },
    });
    expect(lighthouseState(off, { now: at(5) })).toBe("off");
    expect(lighthouseState(planned({ status: "failed" }), { now: at(5) })).toBe(
      "off",
    );
  });

  it("shows dashes and no change for the pages that are still being planned", () => {
    const tiles = overviewTiles(t, planned(), [planned()], { now: at(5) });
    const lighthouse = tiles.find((one) => one.key === "lighthouse")!;
    expect(lighthouse).toMatchObject({ value: "–", change: null });
    expect(lighthouse.note).toBe("audit.overview.notes.stillMeasuring");
  });
});

describe("rateMetric", () => {
  it("rates LCP, CLS and TBT at their limits", () => {
    expect(rateMetric("lcp", 2.5)).toBe("good");
    expect(rateMetric("lcp", 4)).toBe("needs-improvement");
    expect(rateMetric("lcp", 4.1)).toBe("poor");
    expect(rateMetric("cls", 0.1)).toBe("good");
    expect(rateMetric("cls", 0.26)).toBe("poor");
    expect(rateMetric("tbt", 200)).toBe("good");
    expect(rateMetric("tbt", 600)).toBe("needs-improvement");
  });
});

describe("overviewTiles", () => {
  const tiles = overviewTiles(t, runs[0]!, runs);
  const tile = (key: string) => tiles.find((one) => one.key === key)!;

  it("has the six tiles in the order of the design", () => {
    expect(tiles.map((one) => one.key)).toEqual([
      "pages",
      "findings",
      "lighthouse",
      "cwv",
      "response",
      "content",
    ]);
  });

  it("changes against the previous run, green where it got better", () => {
    expect(tile("pages")).toMatchObject({ value: "90", change: "+1" });
    expect(tile("pages").tone).toBe("neutral");
    expect(tile("findings")).toMatchObject({
      value: "30",
      change: "−3",
      tone: "better",
      severities: { critical: 0, warning: 2, info: 28 },
    });
    expect(tile("response")).toMatchObject({
      value: "240",
      unit: "ms",
      change: "−22 ms",
      tone: "better",
    });
    expect(tile("content")).toMatchObject({
      value: "27",
      change: "−6",
      tone: "better",
    });
  });

  it("shows the mobile score rated, and the mobile Core Web Vitals", () => {
    expect(tile("lighthouse")).toMatchObject({
      value: "58",
      rating: "needs-improvement",
      change: "+6",
      tone: "better",
    });
    expect(tile("lighthouse").note).toContain("desktop");
    expect(tile("cwv")).toMatchObject({ value: "4", change: "+1" });
    expect(tile("cwv").unit).toContain('"count":9');
  });

  it("leaves out what an older run never measured", () => {
    const old = overviewTiles(t, oldest, [oldest]);
    const find = (key: string) => old.find((one) => one.key === key)!;
    expect(find("lighthouse")).toMatchObject({ value: "–", rating: null });
    expect(find("lighthouse").note).toBe("audit.overview.notes.noLighthouse");
    expect(find("cwv").value).toBe("–");
    expect(find("content").value).toBe("–");
    expect(find("content").change).toBeNull();
    expect(find("pages").change).toBeNull();
  });

  it("shows dashes and no change while Lighthouse measures", () => {
    const measuring = run("m", {
      summary: {
        ...run("x").summary!,
        lighthouse: {
          pending: 14,
          done: 4,
          failed: 2,
          averageScore: { mobile: 58, desktop: 84 },
          averages: { mobile: averages(), desktop: averages() },
        },
      },
    });
    const list = [measuring, ...runs];
    const now = overviewTiles(t, measuring, list);
    expect(now.find((one) => one.key === "lighthouse")).toMatchObject({
      value: "–",
      unit: undefined,
      change: null,
      rating: null,
    });
    expect(now.find((one) => one.key === "cwv")).toMatchObject({
      value: "–",
      unit: undefined,
      change: null,
    });
  });

  it("says how far Lighthouse is while it still measures", () => {
    const measuring = run("m", {
      summary: {
        ...run("x").summary!,
        lighthouse: {
          pending: 14,
          done: 4,
          failed: 2,
          averageScore: { mobile: null, desktop: null },
        },
      },
    });
    const tilesNow = overviewTiles(t, measuring, [measuring]);
    expect(lighthouseState(measuring)).toBe("measuring");
    expect(tilesNow.find((one) => one.key === "lighthouse")?.note).toContain(
      '"done":6,"total":20',
    );
    expect(tilesNow.find((one) => one.key === "cwv")?.value).toBe("–");
  });

  it("falls back to the average score of runs from before the averages", () => {
    const legacy = run("l", {
      summary: {
        ...run("x").summary!,
        lighthouse: {
          pending: 0,
          done: 3,
          failed: 0,
          averageScore: { mobile: 71, desktop: null },
        },
      },
    });
    expect(performanceScore(legacy, "mobile")).toBe(71);
    expect(performanceScore(legacy, "desktop")).toBeNull();
    expect(lighthouseState(legacy)).toBe("ready");
  });
});

describe("overviewFigures", () => {
  const figures = (
    tile: Parameters<typeof overviewFigures>[1],
    device = "mobile" as const,
  ) => overviewFigures(t, tile, runs[0]!, runs, { device, monitoring: null });

  it("counts the findings and what changed", () => {
    expect(figures("findings").map((f) => f.value)).toEqual([
      "0",
      "2",
      "28",
      "2",
      "4",
    ]);
  });

  it("gives the scores of the chosen device, rated", () => {
    const mobile = figures("lighthouse");
    expect(mobile[0]).toMatchObject({
      value: "58",
      rating: "needs-improvement",
    });
    expect(mobile[1]).toMatchObject({ value: "91", rating: "good" });
    expect(figures("lighthouse", "desktop" as never)[0]?.value).toBe("84");
    expect(mobile.map((f) => f.key)).not.toContain("measured");
  });

  it("counts the measured pages of the chosen device, not of both", () => {
    const withCounts = (measured: {
      done: number;
      failed: number;
      total: number;
    }) =>
      overviewFigures(t, "lighthouse", runs[0]!, runs, {
        device: "mobile",
        monitoring: null,
        measured,
      }).at(-1);
    const figure = withCounts({ done: 9, failed: 1, total: 10 });
    expect(figure?.key).toBe("measured");
    expect(figure?.value).toContain('"a":9,"b":10');
    expect(figure?.sub).toContain('"count":1');
  });

  it("shows the older mean score when the run has no averages", () => {
    const legacy = run("l", {
      summary: {
        ...run("x").summary!,
        lighthouse: {
          pending: 0,
          done: 3,
          failed: 0,
          averageScore: { mobile: 71, desktop: null },
        },
      },
    });
    const [performance] = overviewFigures(t, "lighthouse", legacy, [legacy], {
      device: "mobile",
      monitoring: null,
    });
    expect(performance).toMatchObject({
      value: "71",
      rating: "needs-improvement",
    });
  });

  it("adds the OnPage monitoring share only when it is known", () => {
    expect(figures("cwv").map((f) => f.key)).not.toContain("monitoring");
    const withShare = overviewFigures(t, "cwv", runs[0]!, runs, {
      device: "mobile",
      monitoring: { percent: 89.1, pages: 64, asOf: "2026-12-14T00:00:00Z" },
    });
    const share = withShare.find((f) => f.key === "monitoring");
    expect(share).toMatchObject({ value: "89,1 %", onpage: true });
    expect(share?.sub).toContain('"count":"64"');
  });

  it("rates the mobile vitals and shows desktop as a count", () => {
    const [lcp, cls, tbt, desktop] = figures("cwv");
    expect(lcp).toMatchObject({ value: "3,1 s", rating: "needs-improvement" });
    expect(cls).toMatchObject({ value: "0,04", rating: "good" });
    expect(tbt?.rating).toBe("needs-improvement");
    expect(desktop?.value).toContain('"good":8');
  });

  it("links the slow pages and compares them with the previous run", () => {
    const slow = figures("response")[0]!;
    expect(slow).toMatchObject({ value: "2", change: "−2", tone: "better" });
    expect(slow.link).toEqual({ tab: "pages", slow: "true" });
    expect(figures("response")[1]?.value).toBe("84 KB");
  });

  it("has dashes where the run has no profile", () => {
    const bare = overviewFigures(t, "pages", oldest, [oldest], {
      device: "mobile",
      monitoring: null,
    });
    expect(bare.map((f) => f.value)).toEqual(["0", "2", "–", "–"]);
  });

  it("shows no sitemap figure for a run that read no sitemap", () => {
    const none = run("n", {
      summary: {
        ...run("x").summary!,
        profile: profile({
          structure: {
            ...profile().structure,
            sitemapCompared: 0,
            orphans: null,
          },
        }),
      },
    });
    const values = overviewFigures(t, "pages", none, [none], {
      device: "mobile",
      monitoring: null,
    }).map((f) => f.value);
    expect(values.slice(2)).toEqual(["–", "–"]);
  });
});

describe("lists of the latest run", () => {
  it("takes the five biggest checks, ties by id", () => {
    const { rows, total } = topChecks(runs[0]!);
    expect(rows.map((r) => r.checkId)).toEqual([
      "title-long",
      "h1-missing",
      "meta-short",
      "a",
    ]);
    expect(total).toBe(4);
    expect(topChecks(runs[0]!, 2).rows).toHaveLength(2);
    expect(
      topChecks(
        run("e", { summary: { ...run("x").summary!, findings: undefined } }),
      ).total,
    ).toBe(0);
  });

  it("builds the response, status, depth and content rows from the profile", () => {
    expect(responseRows(runs[0]!)?.map((r) => r.count)).toEqual([38, 33, 8, 2]);
    expect(responseRows(oldest)).toBeNull();
    expect(statusRows(runs[0]!)?.map((r) => `${r.key}:${r.count}`)).toEqual([
      "2xx:81",
      "3xx:6",
      "4xx:3",
      "5xx:0",
    ]);
    expect(depthCounts(runs[0]!)).toEqual([1, 14, 41, 26, 6, 2]);
    expect(depthCounts(oldest)).toBeNull();
  });

  it("compares each content problem and links its pages", () => {
    const rows = contentRows(t, runs[0]!, runs)!;
    expect(rows.map((r) => [r.key, r.count, r.change])).toEqual([
      ["thin", 12, "−2"],
      ["missingAlt", 7, "−2"],
      ["noindex", 3, "±0"],
      ["missingTitle", 0, "−1"],
      ["missingDescription", 5, "−1"],
    ]);
    expect(rows[0]?.link).toEqual({ tab: "pages", words: "thin" });
    expect(rows[2]?.link).toEqual({ tab: "pages", noindex: "true" });
    expect(contentTotal(runs[0]!)).toBe(27);
    expect(contentRows(t, oldest, [oldest])).toBeNull();
    expect(contentRows(t, runs[0]!, [runs[0]!, oldest])![0]?.change).toBeNull();
  });

  it("links each tile to the matching list of the run", () => {
    expect(tileLink("findings")).toEqual({ tab: "pages" });
    expect(tileLink("cwv")).toEqual({ tab: "performance" });
    expect(tileLink("lighthouse")).toBeNull();
    expect(tileLink("content")).toBeNull();
  });
});

const measurement = (
  status: AuditMeasurement["status"],
  values: Partial<AuditMeasurement> = {},
): AuditMeasurement => ({
  id: "m",
  status,
  measuredAt: null,
  lighthouseVersion: null,
  runDurationMs: null,
  errorMessage: null,
  hasPayload: false,
  scores: null,
  metrics: null,
  ratings: {},
  failedAudits: null,
  ...values,
});

const scores = (performance: number) => ({
  performance,
  accessibility: 95,
  bestPractices: 60,
  seo: 40,
});

const metrics = (lcp: number, cls: number, tbt: number) => ({
  lcp,
  cls,
  tbt,
  fcp: null,
  speedIndex: null,
  tti: null,
  ttfb: null,
});

const data: AuditLighthouseData = {
  enabled: true,
  summary: {
    pending: 1,
    done: 3,
    failed: 0,
    averageScore: { mobile: null, desktop: null },
  },
  failures: [],
  pages: [
    [95, metrics(2, 0.05, 100)],
    [70, metrics(3, 0.2, 300)],
    [30, metrics(5, 0.3, 700)],
  ]
    .map(([score, m], index) => ({
      auditPageId: index,
      url: `https://example.com/${index}`,
      reason: "start" as const,
      pattern: null,
      mobile: measurement("done", {
        scores: scores(score as number),
        metrics: m as ReturnType<typeof metrics>,
      }),
      desktop: null,
    }))
    .concat({
      auditPageId: 9,
      url: "https://example.com/9",
      reason: "start",
      pattern: null,
      mobile: measurement("pending"),
      desktop: null,
    }),
};

describe("rating rows", () => {
  it("counts the pages per rating of each category, mobile only", () => {
    const [performance, accessibility, practices, seo] = lighthouseRatingRows(
      t,
      data,
      "mobile",
    );
    expect(performance).toMatchObject({
      good: 1,
      improve: 1,
      poor: 1,
      pending: 1,
    });
    expect(accessibility).toMatchObject({ good: 3, improve: 0, poor: 0 });
    expect(practices).toMatchObject({ good: 0, improve: 3, poor: 0 });
    expect(seo).toMatchObject({ good: 0, improve: 0, poor: 3 });
    expect(lighthouseRatingRows(t, data, "desktop")[0]).toMatchObject({
      good: 0,
      pending: 0,
    });
  });

  it("counts LCP, CLS and TBT, never INP", () => {
    const rows = vitalsRatingRows(t, data, "mobile");
    expect(rows.map((r) => r.key)).toEqual(["lcp", "cls", "tbt"]);
    expect(rows[0]).toMatchObject({ good: 1, improve: 1, poor: 1 });
    expect(rows[1]).toMatchObject({ good: 1, improve: 1, poor: 1 });
    expect(rows[2]).toMatchObject({ good: 1, improve: 1, poor: 1 });
  });
});

describe("history", () => {
  it("uses completed, evaluated runs, oldest first", () => {
    const failed = run("f", { status: "failed" });
    const noSummary = run("n", { summary: null });
    expect(
      historyRuns([failed, runs[0]!, noSummary, older]).map((r) => r.cuid),
    ).toEqual(["r0", "r1"]);
  });

  it("draws the findings by severity as a stack", () => {
    const [chart] = historyCharts(t, "findings", runs, "mobile");
    expect(chart?.kind).toBe("stack");
    expect(chart?.series.map((s) => s.key)).toEqual([
      "critical",
      "warning",
      "info",
    ]);
    expect(chart?.series[2]?.values).toEqual([28, 30, 28]);
    expect(chart?.runs.map((r) => r.label)).toEqual([
      "27.11.",
      "04.12.",
      "11.12.",
    ]);
  });

  it("leaves gaps for runs without Lighthouse and skips an empty chart", () => {
    const [score] = historyCharts(t, "lighthouse", runs, "mobile");
    expect(score?.series[0]?.values).toEqual([null, 52, 58]);
    expect(score?.domain).toEqual({ min: 0, max: 100 });
    expect(historyCharts(t, "lighthouse", [oldest], "mobile")).toEqual([]);
    expect(historyCharts(t, "content", [oldest], "mobile")).toEqual([]);
  });

  it("gives LCP and good pages for both devices", () => {
    const charts = historyCharts(t, "cwv", runs, "mobile");
    expect(charts.map((c) => c.key)).toEqual(["lcp", "good"]);
    expect(charts[1]?.series.map((s) => s.key)).toEqual(["mobile", "desktop"]);
    expect(charts[1]?.kind).toBe("group");
    /* The oldest run has no values; it is left out of the bars. */
    expect(charts[1]?.series[0]?.values).toEqual([3, 4]);
    expect(charts[1]?.runs).toHaveLength(2);
    expect(charts[0]?.series[0]?.format(3.1)).toBe("3,1 s");
  });

  it("makes a table of the same values, newest run first", () => {
    const table = historyTable(historyCharts(t, "response", runs, "mobile"));
    expect(table.columns).toHaveLength(1);
    expect(table.rows.map((r) => [r.label, r.cells[0]])).toEqual([
      ["11.12.", "240 ms"],
      ["04.12.", "262 ms"],
      ["27.11.", "240 ms"],
    ]);
    const content = historyTable(historyCharts(t, "content", runs, "mobile"));
    expect(content.rows).toHaveLength(2);
    expect(historyTable([])).toEqual({
      columns: [],
      changes: false,
      rows: [],
    });
  });

  it("adds the change against the run before to a lone series", () => {
    const table = historyTable(historyCharts(t, "response", runs, "mobile"));
    expect(table.changes).toBe(true);
    expect(table.rows.map((r) => r.change?.text ?? null)).toEqual([
      "−22 ms",
      "+22 ms",
      null,
    ]);
    expect(table.rows[0]?.change?.tone).toBe("better");
    expect(table.rows[1]?.change?.tone).toBe("worse");
    const content = historyTable(historyCharts(t, "content", runs, "mobile"));
    expect(content.changes).toBe(false);
  });

  it("puts each value of a table under its own run when the charts start at different runs", () => {
    const run = (key: string) => ({ key, label: key });
    const line = (key: string, values: Array<number | null>) => ({
      key,
      label: key,
      color: "blue" as const,
      values,
      format: (value: number) => String(value),
    });
    const table = historyTable([
      {
        key: "lcp",
        title: "lcp",
        kind: "line",
        runs: [run("b"), run("c")],
        series: [line("mobile", [3, 2.5])],
      },
      {
        key: "good",
        title: "good",
        kind: "group",
        runs: [run("a"), run("b"), run("c")],
        series: [line("mobile", [1, 2, 3])],
      },
    ]);
    expect(table.rows.map((r) => [r.key, r.cells])).toEqual([
      ["c", ["2.5", "3"]],
      ["b", ["3", "2"]],
      ["a", ["–", "1"]],
    ]);
  });

  it("names the columns of a table with two charts", () => {
    const table = historyTable(historyCharts(t, "cwv", runs, "mobile"));
    expect(table.columns).toHaveLength(4);
    expect(table.columns[0]?.label).toContain("audit.overview.history.lcp");
  });
});

describe("scoreTicks", () => {
  it("starts under the lowest value and ends at the top", () => {
    expect(scoreTicks([52, 58, 90], { min: 0, max: 100 })).toEqual([
      40, 60, 80, 100,
    ]);
    expect(scoreTicks([], { min: 0, max: 100 })).toEqual([
      0, 20, 40, 60, 80, 100,
    ]);
    expect(scoreTicks([99], { min: 0, max: 100 })).toEqual([80, 100]);
  });
});

describe("deviceCounts", () => {
  const done = (status: AuditMeasurement["status"]) =>
    ({ status }) as AuditMeasurement;
  const data = {
    enabled: true,
    summary: {
      pending: 0,
      done: 0,
      failed: 0,
      averageScore: { mobile: null, desktop: null },
    },
    failures: [],
    pages: [
      { mobile: done("done"), desktop: done("done") },
      { mobile: done("failed"), desktop: done("done") },
      { mobile: done("pending"), desktop: null },
    ],
  } as unknown as AuditLighthouseData;

  it("counts per device, so the two devices are not added up", () => {
    expect(deviceCounts(data, "mobile")).toEqual({
      done: 1,
      failed: 1,
      total: 3,
    });
    expect(deviceCounts(data, "desktop")).toEqual({
      done: 2,
      failed: 0,
      total: 2,
    });
  });
});

describe("lastMeasured", () => {
  it("takes the next older run with a score, also from before the averages", () => {
    const legacy = run("l", {
      createdAt: "2026-12-01T05:00:00.000Z",
      summary: {
        ...run("x").summary!,
        lighthouse: {
          pending: 0,
          done: 3,
          failed: 0,
          averageScore: { mobile: 71, desktop: null },
        },
      },
    });
    const bare = run("n", {
      summary: { ...run("x").summary!, lighthouse: undefined },
    });
    expect(lastMeasured([bare, legacy], bare)?.run.cuid).toBe("l");
    expect(lastMeasured([bare, runs[1]!], bare)?.averages?.performance).toBe(
      52,
    );
    expect(lastMeasured([bare], bare)).toBeNull();
  });
});

describe("score colours", () => {
  it("draws the SEO line grey, not red", () => {
    const [chart] = historyCharts(t, "lighthouse", runs, "mobile");
    expect(chart?.series.map((line) => line.color)).toEqual([
      "blue",
      "green",
      "orange",
      "grey",
    ]);
  });
});
