/* What the OnPage overview and a shared OnPage area both derive. */

export type OnpageOverview = {
  trend: Array<{ date: string; pagesLive?: number | null }>;
  summary: {
    pagesLive: number;
    pagesPending: number;
    pagesUnreachable: number;
    httpErrors: number;
    cwvGoodPct: number | null;
    sitemapCoveragePct: number | null;
  } | null;
  deltas: Partial<Record<string, number | null>>;
  measuredOn: string | null;
};

/**
 * There is no crawl entity: the nightly rollup is compared with the oldest
 * rollup day of the window. Null when only one day (or a live snapshot) exists,
 * because a day compared with itself would read as "nothing changed".
 */
export function onpageBaselineDate(onpage: OnpageOverview): string | null {
  if (Object.keys(onpage.deltas).length === 0) return null;
  const first = onpage.trend.find(
    (point) => typeof point.pagesLive === "number",
  );
  return first && first.date !== onpage.measuredOn ? first.date : null;
}

/**
 * Before the first rollup the server computes a snapshot on the fly, which for
 * a property without any page is a row of zeros. That is "nothing yet", not
 * four measurements.
 */
export const knowsPages = (summary: NonNullable<OnpageOverview["summary"]>) =>
  summary.pagesLive + summary.pagesPending + summary.pagesUnreachable > 0 ||
  summary.httpErrors > 0 ||
  summary.cwvGoodPct !== null ||
  summary.sitemapCoveragePct !== null;

type TrendDay = {
  date: string;
  http3xx?: number | null;
  http4xx?: number | null;
  http5xx?: number | null;
  cwvGoodPct?: number | null;
};

/** The days with a rollup, oldest first; a day with vitals only has no codes. */
export const statusDays = (trend: readonly TrendDay[]) =>
  trend
    .filter((point) => typeof point.http3xx === "number")
    .map((point) => ({
      date: point.date,
      http3xx: point.http3xx!,
      http4xx: point.http4xx ?? 0,
      http5xx: point.http5xx ?? 0,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

/** The days with a share of good vitals, oldest first. */
export const cwvDays = (trend: readonly TrendDay[]) =>
  trend
    .filter((point) => typeof point.cwvGoodPct === "number")
    .map((point) => ({ date: point.date, goodPct: point.cwvGoodPct! }))
    .sort((a, b) => a.date.localeCompare(b.date));

export const SITEMAP_ROWS = 5;

const SITEMAP_ORDER = { error: 0, warn: 1, ok: 2 } as const;

/** The worst sitemaps first, five of them. */
export const worstSitemaps = <
  T extends { url: string; status: "ok" | "warn" | "error" },
>(
  sitemaps: readonly T[],
) =>
  [...sitemaps]
    .sort(
      (a, b) =>
        SITEMAP_ORDER[a.status] - SITEMAP_ORDER[b.status] ||
        a.url.localeCompare(b.url),
    )
    .slice(0, SITEMAP_ROWS);
