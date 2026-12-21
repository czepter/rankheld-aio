/*
 * The Lighthouse row of the OnPage overview: five tiles read from the run
 * summaries of the site audit, the weakest pages of one category and its
 * course over the runs. A run without a value gives "–", never 0.
 */
import type { AuditRunDto } from "~~/shared/types/audit";
import type { LighthouseDevice } from "~~/shared/types/lighthouse";
import { formatCount } from "~~/shared/utils/detail-format";
import { scoreRating, type LighthouseRating } from "~~/shared/utils/lighthouse";
import {
  deltaTone,
  formatCountDelta,
  type DeltaTone,
} from "~~/shared/utils/rh-delta";

import type { AuditLighthouseData } from "./audit-lighthouse";
import {
  DASH,
  historyRuns,
  performanceScore,
  previousWith,
  type HistoryChart,
} from "./audit-overview";
import { shortDay } from "./audit-results";

type Translate = (
  key: string,
  params?: Record<string, string | number>,
) => string;

export const SCORE_TILES = [
  "performance",
  "accessibility",
  "bestPractices",
  "seo",
] as const;
export type ScoreTile = (typeof SCORE_TILES)[number];
export type LighthouseTileKey = ScoreTile | "vitals";

const averagesOf = (run: AuditRunDto, device: LighthouseDevice) =>
  run.summary?.lighthouse?.averages?.[device] ?? null;

const scoreOf = (
  run: AuditRunDto,
  device: LighthouseDevice,
  key: ScoreTile,
): number | null =>
  key === "performance"
    ? performanceScore(run, device)
    : (averagesOf(run, device)?.[key] ?? null);

/** The newest run with a score on either device. */
export const measuredRun = (runs: readonly AuditRunDto[]) =>
  runs.find(
    (run) =>
      performanceScore(run, "mobile") !== null ||
      performanceScore(run, "desktop") !== null,
  ) ?? null;

/** How far Lighthouse is with a run; null when nothing is waiting. */
export function measureProgress(run: AuditRunDto | null) {
  const summary = run?.summary?.lighthouse;
  if (!summary || summary.pending === 0) return null;
  const done = summary.done + summary.failed;
  return { done, total: done + summary.pending };
}

/** "Audit vom 18.12. · 9 von 10 Seiten gemessen" */
export function measuredLine(
  t: Translate,
  run: AuditRunDto,
  device: LighthouseDevice,
): string {
  const date = shortDay(run.createdAt);
  const progress = measureProgress(run);
  if (progress) return t("audit.onpage.measuring", { date, ...progress });
  const summary = run.summary?.lighthouse;
  const measured = averagesOf(run, device)?.measured;
  if (!summary || !measured) return t("audit.onpage.run", { date });
  /* The summary counts measurements, two per page. */
  const pages = Math.ceil((summary.done + summary.failed) / 2);
  return t("audit.onpage.pages", {
    date,
    measured,
    total: Math.max(pages, measured),
  });
}

export type LighthouseTile = {
  key: LighthouseTileKey;
  label: string;
  value: string;
  unit?: string;
  rating: LighthouseRating | null;
  change: string | null;
  tone: DeltaTone;
  note: string;
};

const compare = (now: number | null, before: number | null) => {
  if (now === null || before === null) {
    return { change: null, tone: "neutral" as const };
  }
  const delta = now - before;
  return {
    change: formatCountDelta(delta),
    tone: deltaTone(delta, { digits: 0 }),
  };
};

export function lighthouseTiles(
  t: Translate,
  run: AuditRunDto,
  /** Newest first. */
  runs: readonly AuditRunDto[],
  device: LighthouseDevice,
): LighthouseTile[] {
  const other = device === "mobile" ? "desktop" : "mobile";
  const before = (pick: (run: AuditRunDto) => number | null) => {
    const previous = previousWith(runs, run, pick);
    return previous ? pick(previous) : null;
  };

  const scores = SCORE_TILES.map((key): LighthouseTile => {
    const score = scoreOf(run, device, key);
    const second = scoreOf(run, other, key);
    return {
      key,
      label: t(`audit.overview.figures.${key}`),
      value: score === null ? DASH : formatCount(score),
      rating: score === null ? null : scoreRating(score),
      ...compare(
        score,
        before((one) => scoreOf(one, device, key)),
      ),
      note: t(`audit.onpage.other.${other}`, {
        score: second === null ? DASH : formatCount(second),
      }),
    };
  });

  const averages = averagesOf(run, device);
  return [
    ...scores,
    {
      key: "vitals",
      label: t("audit.onpage.vitals"),
      value: averages ? formatCount(averages.good) : DASH,
      unit: averages
        ? t("audit.overview.notes.ofCount", { count: averages.measured })
        : undefined,
      rating: null,
      ...compare(
        averages?.good ?? null,
        before((one) => averagesOf(one, device)?.good ?? null),
      ),
      note: t("audit.onpage.goodPages"),
    },
  ];
}

export type WeakPage = {
  url: string;
  path: string;
  score: number;
  rating: LighthouseRating;
};

const pathOf = (url: string) => {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return url;
  }
};

/** The measured pages with the lowest score, and how many were measured. */
export function weakestPages(
  data: AuditLighthouseData,
  device: LighthouseDevice,
  key: ScoreTile,
  limit = 3,
): { rows: WeakPage[]; total: number } {
  const all = data.pages.flatMap((page): WeakPage[] => {
    const measurement = page[device];
    const score =
      measurement?.status === "done" ? measurement.scores?.[key] : null;
    if (typeof score !== "number") return [];
    return [
      {
        url: page.url,
        path: pathOf(page.url),
        score,
        rating: scoreRating(score),
      },
    ];
  });
  all.sort((a, b) => a.score - b.score || a.path.localeCompare(b.path));
  return { rows: all.slice(0, limit), total: all.length };
}

/** One category over the runs, a line per device. */
export function scoreHistory(
  t: Translate,
  runs: readonly AuditRunDto[],
  key: ScoreTile,
): HistoryChart | null {
  const measured = historyRuns(runs).filter(
    (run) =>
      scoreOf(run, "mobile", key) !== null ||
      scoreOf(run, "desktop", key) !== null,
  );
  if (measured.length === 0) return null;
  return {
    key,
    title: t("audit.onpage.perRun", {
      label: t(`audit.overview.figures.${key}`),
    }),
    kind: "line",
    runs: measured.map((run) => ({
      key: run.cuid,
      label: shortDay(run.createdAt),
    })),
    series: (["mobile", "desktop"] as const).map((device) => ({
      key: device,
      label: t(`audit.overview.devices.${device}`),
      color: device === "mobile" ? ("blue" as const) : ("orange" as const),
      values: measured.map((run) => scoreOf(run, device, key)),
      format: formatCount,
    })),
    domain: { min: 0, max: 100 },
  };
}
