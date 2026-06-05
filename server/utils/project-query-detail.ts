import {
  aggregateProjectPages,
  resolveCanonicalProjectPageIdentity,
  type DailyProjectPageRow,
  type ProjectPageIdentity,
  type ProjectPageRow,
} from "./project-pages";

export type DailyProjectQueryTrendRow = {
  date: string;
  clicks: number;
};

export type HistoricalProjectQueryPageRow = DailyProjectPageRow & {
  date: string;
};

export type HistoricalProjectQueryPage = ProjectPageRow & {
  lastDate: string;
};

export type ProjectQueryDetail = {
  pages: ProjectPageRow[];
  historicalPages: HistoricalProjectQueryPage[];
  trend: DailyProjectQueryTrendRow[];
  coverage: {
    pageCount: number;
    bestPosition: number | null;
    top3Count: number;
    top10Count: number;
  };
  bestPage: ProjectPageRow | null;
  lastDate: string | null;
};

export function aggregateProjectQueryDetail(
  trendRows: DailyProjectQueryTrendRow[],
  pageRows: DailyProjectPageRow[],
  pageIdentities: ProjectPageIdentity[],
  historicalPageRows: HistoricalProjectQueryPageRow[] = [],
): ProjectQueryDetail {
  const trendMap = new Map<string, DailyProjectQueryTrendRow>();

  for (const row of trendRows) {
    const existing = trendMap.get(row.date);

    if (existing) {
      existing.clicks += row.clicks || 0;
    } else {
      trendMap.set(row.date, {
        date: row.date,
        clicks: row.clicks || 0,
      });
    }
  }

  const trend = Array.from(trendMap.values()).sort((a, b) =>
    a.date.localeCompare(b.date),
  );
  const pages = aggregateProjectPages(pageRows, pageIdentities);
  const activePageIds = new Set(pages.map((page) => page.id));
  const historicalPageLastDates = new Map<string, string>();
  const pageIdentityById = new Map(
    pageIdentities.map((page) => [page.id, page]),
  );
  const pageIdentityByUrl = new Map(
    pageIdentities.map((page) => [page.url, page]),
  );
  for (const row of historicalPageRows) {
    const identity =
      typeof row.pageId === "number"
        ? (pageIdentityById.get(row.pageId) ??
          pageIdentityByUrl.get(row.pageUrl))
        : pageIdentityByUrl.get(row.pageUrl);

    if (!identity) continue;

    const canonicalIdentity = resolveCanonicalProjectPageIdentity(
      identity,
      pageIdentities,
    );
    const existingDate = historicalPageLastDates.get(canonicalIdentity.cuid);
    if (!existingDate || row.date > existingDate) {
      historicalPageLastDates.set(canonicalIdentity.cuid, row.date);
    }
  }

  const historicalPages = aggregateProjectPages(
    historicalPageRows,
    pageIdentities,
  )
    .filter((page) => !activePageIds.has(page.id))
    .map((page) => ({
      ...page,
      lastDate: historicalPageLastDates.get(page.id) ?? "",
    }))
    .sort((a, b) => {
      const dateComparison = b.lastDate.localeCompare(a.lastDate);
      return dateComparison === 0 ? b.clicks - a.clicks : dateComparison;
    });
  const bestPage =
    pages.some((page) => typeof page.position === "number")
      ? [...pages]
          .filter((page) => typeof page.position === "number")
          .sort((a, b) => a.position! - b.position!)[0]!
      : null;

  return {
    pages,
    historicalPages,
    trend,
    coverage: {
      pageCount: pages.length,
      bestPosition: bestPage?.position ?? null,
      top3Count: pages.filter(
        (page) => typeof page.position === "number" && page.position <= 3,
      ).length,
      top10Count: pages.filter(
        (page) => typeof page.position === "number" && page.position <= 10,
      ).length,
    },
    bestPage,
    lastDate: trend.at(-1)?.date ?? null,
  };
}
