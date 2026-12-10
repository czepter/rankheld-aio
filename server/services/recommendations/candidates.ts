import type { RecommendationCardQuery } from "~~/shared/types/recommendations";

import type { RecommendationCandidateRow } from "#server/repositories/gsc-daily-query.repo";

const round = (value: number, decimals: number) => {
  const factor = 10 ** decimals;

  // `+ 0` turns a rounded -0 into 0.
  return Math.round(value * factor) / factor + 0;
};

export type CandidatePage = {
  pageUrl: string;
  /** Whole number; 0 when under 0.5. */
  possibleClicks: number;
  basis: "reach" | "snippet";
  /** Up to the per-card limit, most possible clicks first. */
  queries: Array<Omit<RecommendationCardQuery, "keywordQueryId" | "change">>;
  impressions: number;
};

/**
 * Groups the candidate rows into pages, in the order the job returned them
 * (possible clicks, then impressions, then URL). The card's value is the sum
 * over every candidate query of the page; the basis is the kind that
 * contributes more of it (a tie goes to `reach`).
 */
export function groupCandidates(
  rows: readonly RecommendationCandidateRow[],
): CandidatePage[] {
  const pages = new Map<string, CandidatePage>();

  for (const row of rows) {
    let page = pages.get(row.pageUrl);
    if (!page) {
      const reach = Number(row.pageReachClicks);
      const snippet = Number(row.pageSnippetClicks);
      page = {
        pageUrl: row.pageUrl,
        possibleClicks: Math.round(reach + snippet),
        basis: reach >= snippet ? "reach" : "snippet",
        queries: [],
        impressions: Number(row.pageImpressions),
      };
      pages.set(row.pageUrl, page);
    }

    page.queries.push({
      query: row.query,
      kind: row.kind,
      impressions: Number(row.impressions),
      clicks: Number(row.clicks),
      position: round(Number(row.position), 2),
      possibleClicks: round(Number(row.possibleClicks), 1),
    });
  }

  return [...pages.values()];
}

/** Previous-window position minus current, one decimal; positive is better. */
export function positionChange(
  previous: number | undefined,
  current: number,
): number | null {
  return previous === undefined ? null : round(previous - current, 1);
}

/** Percent with two decimals. */
export function ctrPercent(clicks: number, impressions: number): number {
  return impressions > 0 ? round((clicks / impressions) * 100, 2) : 0;
}
