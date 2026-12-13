import type { PerformanceTrendPoint } from "~~/shared/utils/project-performance-chart";

function toNumber(value: unknown): number {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

export type RankingKeywordCountRow = {
  date: string;
  top1: unknown;
  top3: unknown;
  top10: unknown;
};

export type RankingPageCountRow = {
  date: string;
  top10: unknown;
};

export type NewEntityCountRow = {
  date: string;
  count: unknown;
};

// Backwards-compatible alias for the keyword first-seen rows.
export type NewKeywordCountRow = NewEntityCountRow;
export type NewPageCountRow = NewEntityCountRow;

export type RankingTrendCounts = {
  keywords: readonly RankingKeywordCountRow[];
  pages: readonly RankingPageCountRow[];
  newKeywords: readonly NewEntityCountRow[];
  newPages: readonly NewEntityCountRow[];
};

export type RankingPeriodTotals = {
  keywordsTop1: unknown;
  keywordsTop3: unknown;
  keywordsTop10: unknown;
  pagesTop10: unknown;
  keywordsTotal: unknown;
  pagesTotal: unknown;
  newKeywords: unknown;
  newPages: unknown;
};

/**
 * Merge per-day ranking-visibility counts onto existing trend points by date.
 * Missing days default every ranking field to 0 so the chart series stay dense.
 */
export function mergeRankingTrendCounts<
  T extends Pick<PerformanceTrendPoint, "date">,
>(
  trend: readonly T[],
  counts: RankingTrendCounts,
): Array<
  T & {
    keywordsTop1: number;
    keywordsTop3: number;
    keywordsTop10: number;
    pagesTop10: number;
    newKeywords: number;
    newPages: number;
  }
> {
  const keywordsByDate = new Map(
    counts.keywords.map((row) => [String(row.date), row]),
  );
  const pagesByDate = new Map(
    counts.pages.map((row) => [String(row.date), row]),
  );
  const newKeywordsByDate = new Map(
    counts.newKeywords.map((row) => [String(row.date), row]),
  );
  const newPagesByDate = new Map(
    counts.newPages.map((row) => [String(row.date), row]),
  );

  return trend.map((point) => {
    const date = String(point.date);
    const keywordRow = keywordsByDate.get(date);
    const pageRow = pagesByDate.get(date);
    const newKeywordRow = newKeywordsByDate.get(date);
    const newPageRow = newPagesByDate.get(date);

    return {
      ...point,
      keywordsTop1: toNumber(keywordRow?.top1),
      keywordsTop3: toNumber(keywordRow?.top3),
      keywordsTop10: toNumber(keywordRow?.top10),
      pagesTop10: toNumber(pageRow?.top10),
      newKeywords: toNumber(newKeywordRow?.count),
      newPages: toNumber(newPageRow?.count),
    };
  });
}

/**
 * Build the KPI-card summary numbers (distinct entities that reached the bucket
 * at least once in the period) and their deltas versus the comparison period.
 */
export function rankingPeriodReach(
  current: RankingPeriodTotals,
  previous: RankingPeriodTotals,
) {
  const total = (value: unknown) => toNumber(value);
  const delta = (currentValue: unknown, previousValue: unknown) =>
    toNumber(currentValue) - toNumber(previousValue);

  return {
    keywordsTotal: total(current.keywordsTotal),
    keywordsDelta: delta(current.keywordsTotal, previous.keywordsTotal),
    pagesTotal: total(current.pagesTotal),
    pagesDelta: delta(current.pagesTotal, previous.pagesTotal),
    keywordsTop1Total: total(current.keywordsTop1),
    keywordsTop1Delta: delta(current.keywordsTop1, previous.keywordsTop1),
    keywordsTop3Total: total(current.keywordsTop3),
    keywordsTop3Delta: delta(current.keywordsTop3, previous.keywordsTop3),
    keywordsTop10Total: total(current.keywordsTop10),
    keywordsTop10Delta: delta(current.keywordsTop10, previous.keywordsTop10),
    pagesTop10Total: total(current.pagesTop10),
    pagesTop10Delta: delta(current.pagesTop10, previous.pagesTop10),
    newKeywordsTotal: total(current.newKeywords),
    newKeywordsDelta: delta(current.newKeywords, previous.newKeywords),
    newPagesTotal: total(current.newPages),
    newPagesDelta: delta(current.newPages, previous.newPages),
  };
}
