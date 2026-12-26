import {
  buildAnnotationEvaluationWindow,
  isoDate,
} from "#server/services/annotations/window";
import type {
  AnnotationResponse,
  AnnotationRow,
  AnnotationStatus,
  AnnotationTargetMetric,
  AnnotationTimelineDailyRow,
  AnnotationTimelineItem,
  AnnotationTimelineTarget,
} from "#server/services/annotations/types";

/**
 * Pure presentation/aggregation helpers relocated unchanged from
 * server/utils/project-performance-annotations.ts (sub-project 3, Task 3).
 * `buildAnnotationTimelineItemsFromDailyRows` now takes the injected clock
 * `now: Date = new Date()` instead of an optional `today` string, threading
 * the same clock the entry-point service function received.
 */

export function normalizeAnnotationLinks(value: string[]) {
  return Array.from(
    new Set(
      value
        .flatMap((item) => item.split(/[\n,]+/))
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
        .slice(0, 50),
    ),
  );
}

/** Trimmed and without duplicates. Links are not split: a page url can hold a comma. */
export function normalizeMeasureLinks(value: readonly string[]): string[] {
  return Array.from(
    new Set(value.map((item) => item.trim()).filter((item) => item !== "")),
  ).slice(0, 50);
}

export function calculatePositionDelta(
  beforePosition: number | null,
  afterPosition: number | null,
) {
  if (beforePosition === null || afterPosition === null) return null;

  const delta = beforePosition - afterPosition;
  const sign = delta < 0 ? -1 : 1;
  return (sign * Math.round(Math.abs(delta) * 10)) / 10;
}

export function summarizeAnnotationStatus(
  totalTargets: number,
  rankingTargets: number,
): AnnotationStatus {
  if (totalTargets <= 0 || rankingTargets <= 0) return "kein Ranking";
  if (rankingTargets >= totalTargets) return "rankt";
  return "teilweise";
}

export function buildAnnotationResponse(
  row: AnnotationRow,
  keywords: string[],
  pages: string[],
): AnnotationResponse {
  return {
    id: row.cuid,
    date: row.date,
    note: row.note,
    keywords,
    pages,
    kind: row.kind,
    createdAt: isoDate(row.createdAt),
  };
}

export function average(values: Array<number | null>) {
  const numericValues = values.filter(
    (value): value is number => typeof value === "number",
  );
  if (numericValues.length === 0) return null;

  return (
    Math.round(
      (numericValues.reduce((total, value) => total + value, 0) /
        numericValues.length) *
        10,
    ) / 10
  );
}

export function calculateClicksDeltaPercent(
  beforeClicks: number,
  afterClicks: number,
) {
  if (beforeClicks <= 0) return afterClicks > 0 ? 100 : null;
  return Math.round(((afterClicks - beforeClicks) / beforeClicks) * 100);
}

function buildTargetSummaryLabel(pageCount: number, keywordCount: number) {
  const parts: string[] = [];
  if (pageCount > 0)
    parts.push(`${pageCount} ${pageCount === 1 ? "Page" : "Pages"}`);
  if (keywordCount > 0) {
    parts.push(
      `${keywordCount} ${keywordCount === 1 ? "Keyword" : "Keywords"}`,
    );
  }
  return parts.join(" · ") || "Keine Links";
}

function buildTimelineTarget(metric: AnnotationTargetMetric) {
  const hasRanking =
    metric.afterPosition !== null || metric.currentPosition !== null;
  const position = metric.afterPosition ?? metric.currentPosition;

  return {
    value: metric.target,
    status: hasRanking ? "rankt" : "kein Ranking",
    position,
    positionDelta: calculatePositionDelta(
      metric.beforePosition,
      metric.afterPosition,
    ),
    clicksDeltaPercent: calculateClicksDeltaPercent(
      metric.beforeClicks,
      metric.afterClicks,
    ),
  } satisfies AnnotationTimelineTarget;
}

export function buildAnnotationTimelineItem({
  annotation,
  isPartial,
  keywordMetrics,
  pageMetrics,
}: {
  annotation: AnnotationResponse;
  isPartial: boolean;
  keywordMetrics: AnnotationTargetMetric[];
  pageMetrics: AnnotationTargetMetric[];
}): AnnotationTimelineItem {
  const keywordDetails = keywordMetrics.map(buildTimelineTarget);
  const pageDetails = pageMetrics.map(buildTimelineTarget);
  const targets = [...keywordDetails, ...pageDetails];
  const rankingTargets = targets.filter((target) => target.position !== null);

  return {
    ...annotation,
    targetSummary: {
      keywordCount: annotation.keywords.length,
      pageCount: annotation.pages.length,
      label: buildTargetSummaryLabel(
        annotation.pages.length,
        annotation.keywords.length,
      ),
    },
    summary: {
      status: summarizeAnnotationStatus(targets.length, rankingTargets.length),
      averagePosition: average(targets.map((target) => target.position)),
      positionDelta: average(targets.map((target) => target.positionDelta)),
      isPartial,
    },
    keywordDetails,
    pageDetails,
  };
}

export function buildAnnotationTimelineSummary({
  items,
  limit,
  total,
}: {
  items: AnnotationTimelineItem[];
  limit: number;
  total: number;
}) {
  return {
    total,
    returned: items.length,
    limit,
    hasMore: total > items.length,
    positive: items.filter((item) => (item.summary.positionDelta ?? 0) > 0)
      .length,
    withoutRanking: items.filter(
      (item) => item.summary.status === "kein Ranking",
    ).length,
  };
}

function aggregateDailyRows(
  rows: AnnotationTimelineDailyRow[],
  target: string,
  startDate: string,
  endDate: string,
) {
  let clicks = 0;
  let weightedPosition = 0;
  let weightTotal = 0;

  for (const row of rows) {
    if (row.target !== target || row.date < startDate || row.date > endDate) {
      continue;
    }

    clicks += row.clicks;

    if (row.position !== null) {
      const weight = Math.max(row.impressions, 1);
      weightedPosition += row.position * weight;
      weightTotal += weight;
    }
  }

  return {
    clicks,
    position: weightTotal > 0 ? weightedPosition / weightTotal : null,
  };
}

function groupDailyRowsByTarget(rows: AnnotationTimelineDailyRow[]) {
  const rowsByTarget = new Map<string, AnnotationTimelineDailyRow[]>();
  for (const row of rows) {
    const targetRows = rowsByTarget.get(row.target) ?? [];
    targetRows.push(row);
    rowsByTarget.set(row.target, targetRows);
  }
  return rowsByTarget;
}

export function buildAnnotationTimelineItemsFromDailyRows({
  annotations,
  keywordRows,
  pageRows,
  now = new Date(),
}: {
  annotations: AnnotationResponse[];
  keywordRows: AnnotationTimelineDailyRow[];
  pageRows: AnnotationTimelineDailyRow[];
  now?: Date;
}) {
  const keywordRowsByTarget = groupDailyRowsByTarget(keywordRows);
  const pageRowsByTarget = groupDailyRowsByTarget(pageRows);

  return annotations.map((annotation) => {
    const window = buildAnnotationEvaluationWindow(annotation.date, now);
    const keywordMetrics = annotation.keywords.map((keyword) => {
      const rows = keywordRowsByTarget.get(keyword) ?? [];
      const before = aggregateDailyRows(
        rows,
        keyword,
        window.beforeStartDate,
        window.beforeEndDate,
      );
      const after = aggregateDailyRows(
        rows,
        keyword,
        window.afterStartDate,
        window.afterEndDate,
      );

      return {
        target: keyword,
        beforePosition: before.position,
        afterPosition: after.position,
        currentPosition: after.position,
        beforeClicks: before.clicks,
        afterClicks: after.clicks,
      };
    });
    const pageMetrics = annotation.pages.map((page) => {
      const rows = pageRowsByTarget.get(page) ?? [];
      const before = aggregateDailyRows(
        rows,
        page,
        window.beforeStartDate,
        window.beforeEndDate,
      );
      const after = aggregateDailyRows(
        rows,
        page,
        window.afterStartDate,
        window.afterEndDate,
      );

      return {
        target: page,
        beforePosition: before.position,
        afterPosition: after.position,
        currentPosition: after.position,
        beforeClicks: before.clicks,
        afterClicks: after.clicks,
      };
    });

    return buildAnnotationTimelineItem({
      annotation,
      keywordMetrics,
      pageMetrics,
      isPartial: window.isPartial,
    });
  });
}

export function uniqueTargets(values: string[][]) {
  return Array.from(new Set(values.flat())).filter(Boolean);
}

export function toNullableNumber(value: unknown) {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
