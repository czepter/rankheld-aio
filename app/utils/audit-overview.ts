/*
 * What the overview card of the audit page shows: the six tiles of the latest
 * run, the figures and pictures behind each tile, and the series over the runs.
 * Everything is read from the run summaries; a run without a value gives null
 * or "–", never an invented number.
 */
import type {
  AuditRunDto,
  AuditRunProfile,
  AuditSeverity,
} from "~~/shared/types/audit";
import type {
  AuditLighthouseSummary,
  LighthouseDevice,
  LighthouseRunAverages,
} from "~~/shared/types/lighthouse";

import type { AuditLighthouseData, AuditMeasurement } from "./audit-lighthouse";
import {
  GOOD_CLS,
  GOOD_LCP_S,
  GOOD_TBT_MS,
  OK_CLS,
  OK_LCP_S,
  OK_TBT_MS,
} from "~~/shared/utils/cwv-limits";

import { SEVERITIES, shortDay } from "./audit-results";
import {
  auditComparisonOf,
  isComparableRun,
} from "~~/shared/utils/audit-comparison";
import { performanceScore } from "~~/shared/utils/audit-lighthouse-scores";
import { formatCount, formatTimestampDay } from "~~/shared/utils/detail-format";
import {
  formatBytes,
  formatMetric,
  scoreRating,
  type LighthouseRating,
} from "~~/shared/utils/lighthouse";
import {
  deltaTone,
  formatCountDelta,
  type DeltaTone,
} from "~~/shared/utils/rh-delta";
import type { RhSeriesColor } from "./rh-chart";

type Params = Record<string, string | number>;
type Translate = (key: string, params?: Params, plural?: number) => string;

export const TILE_KEYS = [
  "pages",
  "findings",
  "lighthouse",
  "cwv",
  "response",
  "content",
] as const;
export type TileKey = (typeof TILE_KEYS)[number];
export const DEFAULT_TILE: TileKey = "findings";

export { performanceScore };

export const DASH = "–";

/**
 * The next older completed run, the one a run is compared with. Only a
 * completed run is compared with anything.
 */
export function previousRun(
  runs: readonly AuditRunDto[],
  run: AuditRunDto,
): AuditRunDto | null {
  if (!isComparableRun(run)) return null;
  const index = runs.findIndex((other) => other.cuid === run.cuid);
  if (index === -1) return null;
  return runs.slice(index + 1).find((o) => o.status === "completed") ?? null;
}

/**
 * The nearest older completed run that has the value, the baseline of a
 * change. A run without it (no Lighthouse, never judged) is skipped, so the
 * change still refers to a run that can be compared.
 */
export function previousWith(
  runs: readonly AuditRunDto[],
  run: AuditRunDto,
  pick: (other: AuditRunDto) => number | null | undefined,
): AuditRunDto | null {
  if (!isComparableRun(run)) return null;
  const index = runs.findIndex((other) => other.cuid === run.cuid);
  if (index === -1) return null;
  return (
    runs
      .slice(index + 1)
      .find(
        (other) =>
          other.status === "completed" && typeof pick(other) === "number",
      ) ?? null
  );
}

/* ── Ratings ───────────────────────────────────────────────────────────── */

/* The limits of a good value, the same the server rates the averages with.
   Lab values; INP is never used. */
const LIMITS = {
  lcp: [GOOD_LCP_S, OK_LCP_S],
  cls: [GOOD_CLS, OK_CLS],
  tbt: [GOOD_TBT_MS, OK_TBT_MS],
} as const;

export type RatedMetric = keyof typeof LIMITS;
export const RATED_METRICS: RatedMetric[] = ["lcp", "cls", "tbt"];

export function rateMetric(
  metric: RatedMetric,
  value: number,
): LighthouseRating {
  const [good, ok] = LIMITS[metric];
  if (value <= good) return "good";
  return value <= ok ? "needs-improvement" : "poor";
}

/** Text colour of a rated number. */
export const RATING_TEXT: Record<LighthouseRating, string> = {
  good: "text-green",
  "needs-improvement": "text-orange",
  poor: "text-red",
};

/** Background of a rated bar segment. */
export const RATING_FILL: Record<LighthouseRating, string> = {
  good: "bg-green",
  "needs-improvement": "bg-orange",
  poor: "bg-red",
};

/* ── What a run carries ────────────────────────────────────────────────── */

const lighthouseOf = (run: AuditRunDto | null): AuditLighthouseSummary | null =>
  run?.summary?.lighthouse ?? null;

const averagesOf = (
  run: AuditRunDto | null,
  device: LighthouseDevice,
): LighthouseRunAverages | null =>
  lighthouseOf(run)?.averages?.[device] ?? null;

export type LighthouseState = "off" | "measuring" | "ready";

/** How long after its end a run may still be waiting for Lighthouse to be planned. */
export const PLANNING_WINDOW_MS = 60_000;

/**
 * A completed run is marked finished before its pages are planned for
 * Lighthouse; in that gap it has no Lighthouse summary yet although it will
 * get one. That counts as measuring, for a short while.
 */
export function awaitsPlanning(
  run: AuditRunDto,
  options: { now?: number; canMeasure?: boolean } = {},
): boolean {
  if (lighthouseOf(run)) return false;
  if (run.status !== "completed" || run.options.lighthouse !== "auto") {
    return false;
  }
  if (options.canMeasure === false || !run.finishedAt) return false;
  const age = (options.now ?? Date.now()) - Date.parse(run.finishedAt);
  return age < PLANNING_WINDOW_MS;
}

export function lighthouseState(
  run: AuditRunDto,
  options: { now?: number; canMeasure?: boolean } = {},
): LighthouseState {
  const summary = lighthouseOf(run);
  if (!summary) return awaitsPlanning(run, options) ? "measuring" : "off";
  return summary.pending > 0 ? "measuring" : "ready";
}

export const profileOf = (run: AuditRunDto | null): AuditRunProfile | null =>
  run?.summary?.profile ?? null;

export const CONTENT_KEYS = [
  "thin",
  "missingAlt",
  "noindex",
  "missingTitle",
  "missingDescription",
] as const;
export type ContentKey = (typeof CONTENT_KEYS)[number];

export function contentTotal(run: AuditRunDto | null): number | null {
  const content = profileOf(run)?.content;
  return content
    ? CONTENT_KEYS.reduce((sum, key) => sum + content[key], 0)
    : null;
}

export const findingsTotal = (run: AuditRunDto | null): number | null =>
  run?.summary?.findings?.total ?? null;

/* ── Tiles ─────────────────────────────────────────────────────────────── */

export type OverviewTile = {
  key: TileKey;
  label: string;
  value: string;
  unit?: string;
  /** Colours the number. */
  rating: LighthouseRating | null;
  /** Against the previous completed run, null where either run has no value. */
  change: string | null;
  tone: DeltaTone;
  note?: string;
  /** The findings tile writes its note by severity. */
  severities?: Record<AuditSeverity, number>;
};

function compare(
  now: number | null | undefined,
  before: number | null | undefined,
  options: { lowerIsBetter?: boolean; neutral?: boolean; suffix?: string } = {},
): Pick<OverviewTile, "change" | "tone"> {
  if (typeof now !== "number" || typeof before !== "number") {
    return { change: null, tone: "neutral" };
  }
  const delta = now - before;
  return {
    change: `${formatCountDelta(delta)}${options.suffix ?? ""}`,
    tone: options.neutral
      ? "neutral"
      : deltaTone(delta, { lowerIsBetter: options.lowerIsBetter, digits: 0 }),
  };
}

const text = (value: number | null | undefined) =>
  typeof value === "number" ? formatCount(value) : DASH;

export function overviewTiles(
  t: Translate,
  run: AuditRunDto,
  /** Newest first; each change is measured against the run before it that has the value. */
  runs: readonly AuditRunDto[],
  options: { now?: number; canMeasure?: boolean } = {},
): OverviewTile[] {
  const summary = run.summary;
  const label = (key: TileKey) => t(`audit.overview.tiles.${key}`);
  const state = lighthouseState(run, options);
  const mobile = averagesOf(run, "mobile");
  const score = performanceScore(run, "mobile");
  const desktopScore = performanceScore(run, "desktop");
  const measuring = lighthouseOf(run);

  const lighthouseNote =
    state === "off"
      ? t("audit.overview.notes.noLighthouse")
      : state === "measuring"
        ? measuring
          ? t("audit.overview.notes.measuring", {
              done: measuring.done + measuring.failed,
              total: measuring.done + measuring.failed + measuring.pending,
            })
          : t("audit.overview.notes.stillMeasuring")
        : desktopScore !== null
          ? t("audit.overview.notes.desktop", { score: desktopScore })
          : score === null
            ? t("audit.overview.notes.noValues")
            : undefined;

  const cwvNote =
    state === "off"
      ? t("audit.overview.notes.noLighthouse")
      : state === "measuring"
        ? t("audit.overview.notes.stillMeasuring")
        : mobile
          ? t("audit.overview.notes.cwvGood")
          : t("audit.overview.notes.noValues");

  const measuringNow = state === "measuring";
  const previousOf = (
    pick: (other: AuditRunDto) => number | null | undefined,
  ) => previousWith(runs, run, pick);
  const previousMobile = averagesOf(
    previousOf((other) => averagesOf(other, "mobile")?.good),
    "mobile",
  );
  const previous = previousRun(runs, run);
  const findings = summary?.findings;
  const comparison = auditComparisonOf(run);
  const findingsChange = comparison?.changeBySeverity;
  // Counted where both runs looked; older runs only have the totals.
  const findingsBefore = findingsChange
    ? findings &&
      findings.total - SEVERITIES.reduce((sum, k) => sum + findingsChange[k], 0)
    : comparison
      ? SEVERITIES.reduce(
          (sum, key) => sum + comparison.previousBySeverity[key],
          0,
        )
      : findingsTotal(previousOf(findingsTotal));
  const avgResponse = summary?.avgResponseTimeMs;
  const content = contentTotal(run);

  return [
    {
      key: "pages",
      label: label("pages"),
      value: formatCount(run.pagesCrawled),
      rating: null,
      ...compare(
        run.pagesCrawled,
        previous ? previous.pagesCrawled : undefined,
        { neutral: true },
      ),
      note: t(run.isComplete ? "audit.kpi.complete" : "audit.kpi.partial"),
    },
    {
      key: "findings",
      label: label("findings"),
      value: text(findings?.total),
      rating: null,
      ...compare(findings?.total, findingsBefore, { lowerIsBetter: true }),
      severities: findings
        ? {
            critical: findings.bySeverity.critical,
            warning: findings.bySeverity.warning,
            info: findings.bySeverity.info,
          }
        : undefined,
    },
    {
      key: "lighthouse",
      label: label("lighthouse"),
      value: measuringNow ? DASH : text(score),
      unit:
        measuringNow || score === null
          ? undefined
          : t("audit.overview.notes.mobile"),
      rating: measuringNow || score === null ? null : scoreRating(score),
      ...(measuringNow
        ? { change: null, tone: "neutral" as const }
        : compare(
            score,
            performanceScore(
              previousOf((other) => performanceScore(other, "mobile")),
              "mobile",
            ),
          )),
      note: lighthouseNote,
    },
    {
      key: "cwv",
      label: label("cwv"),
      value: mobile && !measuringNow ? formatCount(mobile.good) : DASH,
      unit:
        mobile && !measuringNow
          ? t("audit.overview.notes.ofCount", { count: mobile.measured })
          : undefined,
      rating: null,
      ...(measuringNow
        ? { change: null, tone: "neutral" as const }
        : compare(mobile?.good, previousMobile?.good)),
      note: cwvNote,
    },
    {
      key: "response",
      label: label("response"),
      value: text(avgResponse),
      unit: typeof avgResponse === "number" ? "ms" : undefined,
      rating: null,
      ...compare(
        avgResponse,
        previousOf((other) => other.summary?.avgResponseTimeMs)?.summary
          ?.avgResponseTimeMs,
        {
          lowerIsBetter: true,
          suffix: " ms",
        },
      ),
      note: t("audit.kpi.of2xx"),
    },
    {
      key: "content",
      label: label("content"),
      value: text(content),
      rating: null,
      ...compare(content, contentTotal(previousOf(contentTotal)), {
        lowerIsBetter: true,
      }),
      note: t("audit.overview.notes.content", {}, content ?? 2),
    },
  ];
}

/* ── Links into the page list of a run ─────────────────────────────────── */

export type RunLink = { tab: "issues" | "pages" | "performance" } & Record<
  string,
  string
>;

const pages = (extra: Record<string, string> = {}): RunLink => ({
  tab: "pages",
  ...extra,
});

/** The query of the "Seiten öffnen" link of a tile; null where it has none. */
export function tileLink(tile: TileKey): RunLink | null {
  switch (tile) {
    case "lighthouse":
    case "content":
      return null;
    case "cwv":
      return { tab: "performance" };
    case "response":
      return pages({ slow: "true" });
    default:
      return pages();
  }
}

export const ALL_CHECKS_LINK: RunLink = { tab: "issues" };

/** Each row of the content list opens the pages it counts. */
export const CONTENT_LINK: Record<ContentKey, RunLink> = {
  thin: pages({ words: "thin" }),
  missingAlt: pages({ missingAlt: "true" }),
  noindex: pages({ noindex: "true" }),
  missingTitle: pages({ missingTitle: "true" }),
  missingDescription: pages({ missingDescription: "true" }),
};

/* ── Figures of the latest run ─────────────────────────────────────────── */

export type OverviewFigure = {
  key: string;
  label: string;
  value: string;
  rating?: LighthouseRating | null;
  sub?: string;
  change?: string | null;
  tone?: DeltaTone;
  /** The figure links to the pages that make it up. */
  link?: RunLink;
  /** The figure links to the OnPage overview. */
  onpage?: boolean;
};

export type MonitoringShare = {
  /** 0 to 100. */
  percent: number;
  pages: number;
  /** ISO day of the figure. */
  asOf: string | null;
};

/** "1 s", "1,5 s", "800 ms" */
const limitText = (ms: number) =>
  ms >= 1000
    ? `${(ms / 1000).toLocaleString("de-DE", { maximumFractionDigits: 1 })} s`
    : `${formatCount(ms)} ms`;

const percentText = (value: number) =>
  `${value.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;

/** Measurements of one device over the pages of a run. */
export type DeviceCounts = { done: number; failed: number; total: number };

/** What the per-page data says about one device; the totals count both devices otherwise. */
export function deviceCounts(
  data: AuditLighthouseData,
  device: LighthouseDevice,
): DeviceCounts {
  const counts: DeviceCounts = { done: 0, failed: 0, total: 0 };
  for (const measurement of measurementsOf(data, device)) {
    counts.total += 1;
    if (measurement.status === "done") counts.done += 1;
    else if (measurement.status === "failed") counts.failed += 1;
  }
  return counts;
}

export function overviewFigures(
  t: Translate,
  tile: TileKey,
  run: AuditRunDto,
  /** Newest first; the change is measured against the nearest older run with the value. */
  runs: readonly AuditRunDto[],
  options: {
    device: LighthouseDevice;
    monitoring: MonitoringShare | null;
    /** The measurements of the chosen device, once the per-page data is read. */
    measured?: DeviceCounts | null;
  },
): OverviewFigure[] {
  const fig = (
    key: string,
    value: string | number | null | undefined,
    extra: Partial<OverviewFigure> = {},
  ): OverviewFigure => ({
    key,
    label: t(`audit.overview.figures.${key}`),
    value:
      typeof value === "number"
        ? formatCount(value)
        : typeof value === "string"
          ? value
          : DASH,
    ...extra,
  });

  const findings = run.summary?.findings;
  const comparison = auditComparisonOf(run);
  const profile = profileOf(run);

  if (tile === "findings") {
    return [
      fig("critical", findings?.bySeverity.critical),
      fig("warning", findings?.bySeverity.warning),
      fig("info", findings?.bySeverity.info),
      fig("new", comparison?.totals.new),
      fig("fixed", comparison?.totals.fixed),
    ];
  }

  if (tile === "lighthouse") {
    const averages = averagesOf(run, options.device);
    const performance = performanceScore(run, options.device);
    const score = (value: number | null | undefined) => ({
      rating: typeof value === "number" ? scoreRating(value) : null,
    });
    const counts = options.measured;
    return [
      fig("performance", performance, score(performance)),
      fig(
        "accessibility",
        averages?.accessibility,
        score(averages?.accessibility),
      ),
      fig(
        "bestPractices",
        averages?.bestPractices,
        score(averages?.bestPractices),
      ),
      fig("seo", averages?.seo, score(averages?.seo)),
      ...(counts
        ? [
            fig(
              "measured",
              t("audit.overview.ofValue", {
                a: counts.done,
                b: Math.max(counts.total, counts.done),
              }),
              counts.failed > 0
                ? {
                    sub: t("audit.overview.figures.failedMeasurements", {
                      count: counts.failed,
                    }),
                  }
                : {},
            ),
          ]
        : []),
    ];
  }

  if (tile === "cwv") {
    const mobile = averagesOf(run, "mobile");
    const desktop = averagesOf(run, "desktop");
    const metric = (key: RatedMetric) => {
      const value = mobile?.[key] ?? null;
      return fig(
        `${key}Mobile`,
        value === null ? null : formatMetric(key, value),
        { rating: value === null ? null : rateMetric(key, value) },
      );
    };
    const monitoring = options.monitoring;
    return [
      metric("lcp"),
      metric("cls"),
      metric("tbt"),
      fig(
        "desktopGood",
        desktop
          ? t("audit.overview.figures.goodOf", {
              good: desktop.good,
              measured: desktop.measured,
            })
          : null,
      ),
      ...(monitoring
        ? [
            fig("monitoring", percentText(monitoring.percent), {
              onpage: true,
              sub: monitoring.asOf
                ? t(
                    "audit.overview.figures.monitoringSub",
                    {
                      count: formatCount(monitoring.pages),
                      device: t("audit.overview.notes.mobile"),
                      date: formatTimestampDay(monitoring.asOf),
                    },
                    monitoring.pages,
                  )
                : undefined,
            }),
          ]
        : []),
    ];
  }

  if (tile === "response") {
    const speed = profile?.speed;
    const before = profileOf(
      previousWith(runs, run, (other) => profileOf(other)?.speed.slow),
    )?.speed.slow;
    return [
      fig("slowPages", speed?.slow, {
        link: pages({ slow: "true" }),
        ...compare(speed?.slow, before, { lowerIsBetter: true }),
        sub: speed
          ? t("audit.overview.figures.slowSub", {
              limit: limitText(speed.slowMs),
            })
          : undefined,
      }),
      fig(
        "avgSize",
        typeof speed?.avgBytes === "number"
          ? formatBytes(speed.avgBytes)
          : null,
      ),
      fig("failedPages", run.pagesFailed),
      fig("robots", run.urlsSkippedRobots),
    ];
  }

  if (tile === "pages") {
    const structure = profile?.structure;
    return [
      fig("failedPages", run.pagesFailed),
      fig("robots", run.urlsSkippedRobots),
      fig("orphans", structure?.orphans),
      fig(
        "inSitemap",
        structure && structure.sitemapCompared > 0
          ? t("audit.overview.ofValue", {
              a: structure.inSitemap,
              b: structure.sitemapCompared,
            })
          : null,
      ),
    ];
  }

  return [];
}

/* ── Lists and bars of the latest run ──────────────────────────────────── */

export type CheckRow = { checkId: string; count: number };

/** The checks with the most findings, then by id so the order is stable. */
export function topChecks(
  run: AuditRunDto,
  limit = 5,
): { rows: CheckRow[]; total: number } {
  const all = Object.entries(run.summary?.findings?.byCheck ?? {})
    .filter(([, count]) => count > 0)
    .map(([checkId, count]): CheckRow => ({ checkId, count }))
    .sort((a, b) => b.count - a.count || a.checkId.localeCompare(b.checkId));
  return { rows: all.slice(0, limit), total: all.length };
}

export type BarRow = {
  key: string;
  count: number;
  color: RhSeriesColor;
  sub?: string;
  /** Against the previous run. */
  change?: string | null;
  tone?: DeltaTone;
  link?: RunLink;
};

const BUCKET_COLOR = {
  under200: "green",
  under500: "blue",
  under1000: "orange",
  atLeast1000: "red",
} as const;

export function responseRows(run: AuditRunDto): BarRow[] | null {
  const buckets = profileOf(run)?.speed.responseBuckets;
  if (!buckets) return null;
  return (Object.keys(BUCKET_COLOR) as Array<keyof typeof BUCKET_COLOR>).map(
    (key) => ({ key, count: buckets[key], color: BUCKET_COLOR[key] }),
  );
}

const CONTENT_COLOR: Record<ContentKey, RhSeriesColor> = {
  thin: "blue",
  missingAlt: "blue3",
  noindex: "orange",
  missingTitle: "red",
  missingDescription: "grey",
};

export function contentRows(
  t: Translate,
  run: AuditRunDto,
  runs: readonly AuditRunDto[],
): BarRow[] | null {
  const content = profileOf(run)?.content;
  if (!content) return null;
  return CONTENT_KEYS.map((key) => ({
    key,
    count: content[key],
    color: CONTENT_COLOR[key],
    sub: key === "thin" ? t("audit.overview.content.thinSub") : undefined,
    link: CONTENT_LINK[key],
    ...compare(
      content[key],
      profileOf(
        previousWith(runs, run, (other) => profileOf(other)?.content[key]),
      )?.content[key],
      { lowerIsBetter: true },
    ),
  }));
}

const STATUS_COLOR: Record<string, RhSeriesColor> = {
  "2xx": "grey",
  "3xx": "blue",
  "4xx": "orange",
  "5xx": "red",
};

export function statusRows(run: AuditRunDto): BarRow[] | null {
  const classes = run.summary?.byStatusClass;
  if (!classes) return null;
  return Object.keys(STATUS_COLOR).map((key) => ({
    key,
    count: classes[key] ?? 0,
    color: STATUS_COLOR[key]!,
  }));
}

export const DEPTH_LABELS = ["0", "1", "2", "3", "4", "5+"];

export function depthCounts(run: AuditRunDto): number[] | null {
  const depth = profileOf(run)?.structure.depth;
  return depth
    ? [depth.d0, depth.d1, depth.d2, depth.d3, depth.d4, depth.d5plus]
    : null;
}

/* ── Pages by rating (needs the measurements of the run) ───────────────── */

export type RatingRow = {
  key: string;
  label: string;
  sub?: string;
  good: number;
  improve: number;
  poor: number;
  /** Pages that wait for their measurement. */
  pending: number;
};

const SCORE_KEYS = [
  "performance",
  "accessibility",
  "bestPractices",
  "seo",
] as const;
type ScoreKey = (typeof SCORE_KEYS)[number];

const bump = (row: RatingRow, rating: LighthouseRating) => {
  if (rating === "good") row.good += 1;
  else if (rating === "needs-improvement") row.improve += 1;
  else row.poor += 1;
};

/** One row per key, counting the measurements by the rating `rate` gives them. */
function rateRows<K extends string>(
  keys: readonly K[],
  build: (key: K) => RatingRow,
  measurements: AuditMeasurement[],
  rate: (key: K, measurement: AuditMeasurement) => LighthouseRating | null,
): RatingRow[] {
  const rows = keys.map((key) => ({ key, row: build(key) }));
  for (const measurement of measurements) {
    if (measurement.status === "pending") {
      for (const { row } of rows) row.pending += 1;
    } else if (measurement.status === "done") {
      for (const { key, row } of rows) {
        const rating = rate(key, measurement);
        if (rating) bump(row, rating);
      }
    }
  }
  return rows.map(({ row }) => row);
}

const measurementsOf = (data: AuditLighthouseData, device: LighthouseDevice) =>
  data.pages.flatMap((page) => page[device] ?? []);

const blankRow = (key: string, label: string, sub?: string): RatingRow => ({
  key,
  label,
  sub,
  good: 0,
  improve: 0,
  poor: 0,
  pending: 0,
});

/** The four categories, one bar each over the pages measured on a device. */
export function lighthouseRatingRows(
  t: Translate,
  data: AuditLighthouseData,
  device: LighthouseDevice,
): RatingRow[] {
  return rateRows(
    SCORE_KEYS,
    (key) => blankRow(key, t(`audit.overview.figures.${key}`)),
    measurementsOf(data, device),
    (key, measurement) => {
      const score = measurement.scores?.[key];
      return typeof score === "number" ? scoreRating(score) : null;
    },
  );
}

/** LCP, CLS and TBT, one bar each over the pages measured on a device. */
export function vitalsRatingRows(
  t: Translate,
  data: AuditLighthouseData,
  device: LighthouseDevice,
): RatingRow[] {
  return rateRows(
    RATED_METRICS,
    (key) =>
      blankRow(
        key,
        t(`audit.overview.vitals.${key}`),
        t(`audit.overview.vitals.${key}Full`),
      ),
    measurementsOf(data, device),
    (key, measurement) => {
      const value = measurement.metrics?.[key];
      return typeof value === "number" ? rateMetric(key, value) : null;
    },
  );
}

/** The newest run before `run` that has Lighthouse values, with its scores. */
export function lastMeasured(
  runs: readonly AuditRunDto[],
  run: AuditRunDto,
  device: LighthouseDevice = "mobile",
) {
  const index = runs.findIndex((other) => other.cuid === run.cuid);
  for (const other of runs.slice(index + 1)) {
    const averages = averagesOf(other, device);
    if (averages && averages.performance !== null) {
      return { run: other, averages };
    }
    /* Runs from before the averages carry the mean score only. */
    if (!averages && performanceScore(other, device) !== null) {
      return { run: other, averages: null };
    }
  }
  return null;
}

/* ── Over the runs ─────────────────────────────────────────────────────── */

export type HistorySeries = {
  key: string;
  label: string;
  color: RhSeriesColor;
  /** One value per run, oldest first; null where the run has none. */
  values: Array<number | null>;
  /** The number as the table prints it. */
  format: (value: number) => string;
  /** A lone series of the table gets a change column; this is its reading. */
  change?: { lowerIsBetter: boolean; suffix: string };
};

/** Ticks every 20 from just under the lowest value up to the top of the scale. */
export function scoreTicks(
  values: readonly number[],
  domain: { min: number; max: number },
): number[] {
  const lowest = values.length ? Math.min(...values) : domain.min;
  const start = Math.min(
    Math.max(domain.min, Math.floor((lowest - 5) / 20) * 20),
    domain.max - 20,
  );
  const ticks: number[] = [];
  for (let tick = start; tick < domain.max; tick += 20) ticks.push(tick);
  return [...ticks, domain.max];
}

export type HistoryChart = {
  key: string;
  title: string;
  /** Lines, bars stacked per run, or bars side by side per run. */
  kind: "line" | "stack" | "group";
  runs: Array<{ key: string; label: string }>;
  series: HistorySeries[];
  /** Fixed ends of a score axis. */
  domain?: { min: number; max: number };
};

/** The most runs a chart draws. */
export const HISTORY_RUNS = 12;

/** Completed runs that were evaluated, oldest first. */
export function historyRuns(
  runs: readonly AuditRunDto[],
  limit = HISTORY_RUNS,
): AuditRunDto[] {
  return runs
    .filter((run) => run.status === "completed" && run.summary)
    .slice(0, limit)
    .reverse();
}

const count = (value: number) => formatCount(value);

function chart(
  key: string,
  title: string,
  kind: HistoryChart["kind"],
  runs: AuditRunDto[],
  all: HistorySeries[],
  domain?: HistoryChart["domain"],
  /** Leave out the oldest runs that have no value in any series. */
  trim = false,
): HistoryChart[] {
  /* Nothing to draw when no run has a single value. */
  const first = runs.findIndex((_, index) =>
    all.some((one) => one.values[index] !== null),
  );
  if (first === -1) return [];
  const from = trim ? first : 0;
  return [
    {
      key,
      title,
      kind,
      runs: runs.slice(from).map((run) => ({
        key: run.cuid,
        label: shortDay(run.createdAt),
      })),
      series: all.map((one) => ({ ...one, values: one.values.slice(from) })),
      domain,
    },
  ];
}

const series = (
  key: string,
  label: string,
  color: RhSeriesColor,
  runs: AuditRunDto[],
  pick: (run: AuditRunDto) => number | null | undefined,
  format: (value: number) => string = count,
): HistorySeries => ({
  key,
  label,
  color,
  format,
  values: runs.map((run) => pick(run) ?? null),
});

/** The colour of a severity in bars and charts. */
export const SEVERITY_BAR_COLOR: Record<AuditSeverity, RhSeriesColor> = {
  critical: "red",
  warning: "orange",
  info: "grey",
};

const SCORE_COLOR: Record<ScoreKey, RhSeriesColor> = {
  performance: "blue",
  accessibility: "green",
  bestPractices: "orange",
  seo: "grey",
};

/** The pictures over the runs that a tile opens with "Verlauf". */
export function historyCharts(
  t: Translate,
  tile: TileKey,
  allRuns: readonly AuditRunDto[],
  device: LighthouseDevice,
): HistoryChart[] {
  const runs = historyRuns(allRuns);
  const title = (key: string) => t(`audit.overview.history.${key}`);

  if (tile === "findings") {
    return chart(
      "findings",
      title("findings"),
      "stack",
      runs,
      SEVERITIES.map((severity) =>
        series(
          severity,
          t(`audit.kpi.${severity}`),
          SEVERITY_BAR_COLOR[severity],
          runs,
          (run) => run.summary?.findings?.bySeverity[severity],
        ),
      ),
    );
  }

  if (tile === "lighthouse") {
    return chart(
      "score",
      title("score"),
      "line",
      runs,
      SCORE_KEYS.map((key) =>
        series(
          key,
          t(`audit.overview.figures.${key}`),
          SCORE_COLOR[key],
          runs,
          (run) => averagesOf(run, device)?.[key],
        ),
      ),
      { min: 0, max: 100 },
    );
  }

  if (tile === "cwv") {
    const both = (pick: (a: LighthouseRunAverages) => number | null) =>
      (["mobile", "desktop"] as const).map((one) =>
        series(
          one,
          t(`audit.overview.devices.${one}`),
          one === "mobile" ? "blue" : "orange",
          runs,
          (run) => {
            const averages = averagesOf(run, one);
            return averages ? pick(averages) : null;
          },
        ),
      );
    const lcp = both((a) => a.lcp).map((one) => ({
      ...one,
      format: (value: number) => formatMetric("lcp", value),
    }));
    return [
      ...chart("lcp", title("lcp"), "line", runs, lcp, undefined, true),
      ...chart(
        "good",
        title("good"),
        "group",
        runs,
        both((a) => a.good),
        undefined,
        true,
      ),
    ];
  }

  if (tile === "response") {
    return chart(
      "response",
      title("response"),
      "line",
      runs,
      [
        series(
          "response",
          t("audit.overview.tiles.response"),
          "blue",
          runs,
          (run) => run.summary?.avgResponseTimeMs,
          (value) => `${formatCount(value)} ms`,
        ),
      ].map((line) => ({
        ...line,
        change: { lowerIsBetter: true, suffix: " ms" },
      })),
    );
  }

  if (tile === "content") {
    return chart(
      "content",
      title("content"),
      "stack",
      runs,
      CONTENT_KEYS.map((key) =>
        series(
          key,
          t(`audit.overview.content.${key}`),
          CONTENT_COLOR[key],
          runs,
          (run) => profileOf(run)?.content[key],
        ),
      ),
      undefined,
      true,
    );
  }

  return chart(
    "status",
    title("status"),
    "stack",
    runs,
    Object.keys(STATUS_COLOR).map((key) =>
      series(key, key, STATUS_COLOR[key]!, runs, (run) =>
        run.summary?.byStatusClass
          ? (run.summary.byStatusClass[key] ?? 0)
          : null,
      ),
    ),
  );
}

export type HistoryTable = {
  columns: Array<{ key: string; label: string }>;
  /** A lone series that has a reading gets one more column, its change. */
  changes: boolean;
  /** Newest run first. */
  rows: Array<{
    key: string;
    label: string;
    cells: string[];
    /** Against the run before it; null for the oldest or where a value is missing. */
    change: { text: string; tone: DeltaTone } | null;
  }>;
};

function changeBetween(
  now: number | null | undefined,
  before: number | null | undefined,
  rule: { lowerIsBetter: boolean; suffix: string },
): { text: string; tone: DeltaTone } | null {
  if (typeof now !== "number" || typeof before !== "number") return null;
  const delta = now - before;
  return {
    text: `${formatCountDelta(delta)}${rule.suffix}`,
    tone: deltaTone(delta, { lowerIsBetter: rule.lowerIsBetter, digits: 0 }),
  };
}

/** The same values as the charts, one row per run. */
export function historyTable(charts: readonly HistoryChart[]): HistoryTable {
  const many = charts.length > 1;
  const columns = charts.flatMap((one) =>
    one.series.map((line) => ({
      key: `${one.key}:${line.key}`,
      label: many ? `${one.title}, ${line.label}` : line.label,
    })),
  );
  /* Charts of one tile may start at different runs; they are trimmed on
     their own. Every chart's run list is a stretch of the longest one, and
     each cell is found by the run it belongs to. */
  const base = charts.reduce<HistoryChart | undefined>(
    (longest, one) =>
      !longest || one.runs.length > longest.runs.length ? one : longest,
    undefined,
  );
  if (!base) return { columns, changes: false, rows: [] };
  const only = charts.length === 1 && base.series.length === 1 ? base : null;
  const lone = only?.series[0];
  const rule = lone?.change;
  const rows = base.runs.map((run, at) => ({
    key: run.key,
    label: run.label,
    change:
      lone && rule
        ? changeBetween(lone.values[at], lone.values[at - 1], rule)
        : null,
    cells: charts.flatMap((one) => {
      const index = one.runs.findIndex((other) => other.key === run.key);
      return one.series.map((line) => {
        const value = index < 0 ? null : line.values[index];
        return value === null || value === undefined
          ? DASH
          : line.format(value);
      });
    }),
  }));
  return { columns, changes: !!rule, rows: rows.reverse() };
}
