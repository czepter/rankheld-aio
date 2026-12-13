// Pure helpers of the SERP-Keywords tab: which tracked keywords are in the
// band, how they are scored and in which order they are listed.

import type { LandingValues } from "#server/services/performance/landing-values";
import type { SerpOpportunityRow } from "~~/shared/types/serp-opportunities";
import type { StrikingDistanceValueMissingReason } from "~~/shared/types/striking-distance";
import {
  reachabilityOf,
  valueMissingReasonOf,
  valueRawOf,
} from "~~/shared/utils/opportunity-score";
import {
  isInSerpBand,
  scoreSerpKeywords,
  serpKeywordWeights,
  type SerpKeywordSort,
} from "~~/shared/utils/serp-keyword-score";
import {
  bestDeviceOf,
  bestPositionOf,
  lastMeasuredOf,
  searchVolumeOf,
  toSerpDevice,
  type TrackedMarket,
} from "./serp-tracking-helpers";

const round = (value: number, decimals: number) => {
  const factor = 10 ** decimals;

  // `+ 0` turns a rounded -0 into 0.
  return Math.round(value * factor) / factor + 0;
};

/** The markets whose better position is 4 to 20. */
export const marketsInBand = (markets: readonly TrackedMarket[]) =>
  markets.filter((market) => isInSerpBand(bestPositionOf(market)));

export type SerpOpportunityScoring = {
  /** `null`: analytics is not connected or has nothing for the window. */
  values: LandingValues | null;
  /** Says which of the two it is. */
  analyticsConnected: boolean;
};

export type SerpOpportunityFilters = {
  device?: "desktop" | "mobile";
  location?: number;
  group?: string;
};

/**
 * Scores every market of the band against all others and shapes the rows. The
 * trend is filled in later, for the page that is actually returned.
 */
export function scoreMarkets(
  band: readonly TrackedMarket[],
  { values, analyticsConnected }: SerpOpportunityScoring,
): SerpOpportunityRow[] {
  const items = band.map((market) => {
    const rankingUrl = bestDeviceOf(market)?.rankingUrl ?? null;
    const totals = values && rankingUrl ? values.totalsOfUrl(rankingUrl) : null;

    return {
      market,
      rankingUrl,
      searchVolume: searchVolumeOf(market),
      bestPosition: bestPositionOf(market)!,
      valueRaw: values ? valueRawOf(totals, values.valueBasis) : null,
      valueMissingReason: (values
        ? valueMissingReasonOf(totals, values.valueBasis)
        : analyticsConnected
          ? "no_analytics_data"
          : "analytics_not_connected") as StrikingDistanceValueMissingReason | null,
    };
  });

  const weights = serpKeywordWeights(values !== null);
  const parts = scoreSerpKeywords(
    items.map((item) => ({
      searchVolume: item.searchVolume,
      value: item.valueRaw,
      bestPosition: item.bestPosition,
    })),
    values !== null,
  );
  const part = <TRaw>(
    raw: TRaw,
    percentile: number | null,
    weight: number,
  ) => ({
    raw,
    percentile: percentile === null ? null : round(percentile, 4),
    weight,
    points: round(100 * weight * (percentile ?? 0), 4),
  });

  return items.map((item, index) => {
    const { market } = item;
    const scored = parts[index]!;
    const best = bestDeviceOf(market);

    return {
      key: market.key,
      keyword: market.keyword,
      locationCode: market.locationCode,
      languageCode: market.languageCode,
      locationName: market.locationName,
      groupId: market.groupId,
      groupName: market.groupName,
      desktop: toSerpDevice(market.desktop),
      mobile: toSerpDevice(market.mobile),
      searchVolume: item.searchVolume,
      bestPosition: item.bestPosition,
      rankingUrl: item.rankingUrl,
      rankingPageId:
        best?.position != null ? (best.rankingPage?.id ?? null) : null,
      fetchFrequency: best?.fetchFrequency ?? "medium",
      lastMeasuredAt: lastMeasuredOf(market),
      trend: [],
      score: scored.score,
      demand: part(item.searchVolume, scored.demandPct, weights.demand),
      value: {
        ...part(
          item.valueRaw === null ? null : round(item.valueRaw, 4),
          scored.valuePct,
          weights.value,
        ),
        basis: values?.valueBasis ?? null,
      },
      reachability: part(
        round(reachabilityOf(item.bestPosition), 4),
        scored.reachPct,
        weights.reach,
      ),
      valueMissing: item.valueRaw === null,
      valueMissingReason: item.valueMissingReason,
    };
  });
}

const compareText = (left: string, right: string) =>
  left < right ? -1 : left > right ? 1 : 0;

/** The leading key of each sort; higher comes first. */
const SORT_KEYS: Record<SerpKeywordSort, (row: SerpOpportunityRow) => number> =
  {
    score: (row) => row.score,
    volume: (row) => row.searchVolume ?? Number.NEGATIVE_INFINITY,
    // The best position is the smallest number.
    position: (row) => -row.bestPosition,
  };

/**
 * A copy in the chosen order. Ties go to the higher score, then more search
 * volume, then the keyword and market, so paging never repeats or skips a row.
 */
export function sortSerpOpportunities(
  rows: readonly SerpOpportunityRow[],
  sort: SerpKeywordSort,
): SerpOpportunityRow[] {
  const key = SORT_KEYS[sort];

  return [...rows].sort((left, right) => {
    const a = key(left);
    const b = key(right);
    if (a !== b) return b > a ? 1 : -1;

    return (
      right.score - left.score ||
      (right.searchVolume ?? 0) - (left.searchVolume ?? 0) ||
      compareText(left.key, right.key)
    );
  });
}

export function filterSerpOpportunities(
  rows: readonly SerpOpportunityRow[],
  filters: SerpOpportunityFilters,
): SerpOpportunityRow[] {
  return rows.filter(
    (row) =>
      (!filters.device || row[filters.device] !== null) &&
      (filters.location === undefined ||
        row.locationCode === filters.location) &&
      (!filters.group || row.groupId === filters.group),
  );
}

/** The markets and groups present in the band, once each, for the filters. */
export function filterOptions(rows: readonly SerpOpportunityRow[]) {
  const locations = new Map<number, string | null>();
  const groups = new Map<string, string>();

  for (const row of rows) {
    locations.set(row.locationCode, row.locationName);
    if (row.groupId && row.groupName) groups.set(row.groupId, row.groupName);
  }

  return {
    locations: [...locations]
      .map(([code, name]) => ({ code, name }))
      .sort((a, b) => a.code - b.code),
    groups: [...groups]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => compareText(a.name, b.name)),
  };
}
