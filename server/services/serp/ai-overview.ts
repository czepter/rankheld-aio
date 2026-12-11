import type { KeywordRankingDetail } from "~~/shared/types/serp-rankings";
import { toFeatureItems, toFeatures } from "./ranking-shapes";

/**
 * Day counts for the AI overview block over the selected window, same shape
 * and semantics as `summarizeCompareSites`: days measured, days with the
 * block on the page, days where one of its citations is on the own domain,
 * and per cited domain the days it was among the sources.
 */

type AiOverviewRow = { features?: unknown; featureItems?: unknown };

function normalizeDomain(domain: string): string {
  return domain.toLowerCase().replace(/^www\./, "");
}

export function summarizeAiOverview(
  windowRows: readonly AiOverviewRow[],
  domain: string,
): KeywordRankingDetail["aiOverview"] {
  const needle = normalizeDomain(domain);
  let onPageDays = 0;
  let ownDays = 0;
  const sourceDays: Record<string, number> = {};

  for (const row of windowRows) {
    const citations = toFeatureItems(row.featureItems).filter(
      (item) => item.type === "ai_overview",
    );
    if (
      toFeatures(row.features).includes("ai_overview") ||
      citations.length > 0
    ) {
      onPageDays += 1;
    }
    const own = citations.some((item) => {
      if (!item.domain) return false;
      const itemDomain = normalizeDomain(item.domain);
      return itemDomain === needle || itemDomain.endsWith(`.${needle}`);
    });
    if (own) ownDays += 1;

    const domains = new Set(
      citations.flatMap((item) =>
        item.domain ? [normalizeDomain(item.domain)] : [],
      ),
    );
    for (const cited of domains) {
      sourceDays[cited] = (sourceDays[cited] ?? 0) + 1;
    }
  }

  return { measuredDays: windowRows.length, onPageDays, ownDays, sourceDays };
}
