import { addDaysIso } from "#server/utils/date-window";
import { ownRankForDomain } from "#server/workers/lib/serp/dataforseo";
import type {
  RankHistoryPoint,
  SerpAiOverviewSection,
  SerpFeatureFlag,
  SerpFeatureItem,
  SerpResultItem,
  SerpSnapshot,
} from "~~/shared/types/serp-rankings";
import { findOwnProfile, ownProfileLabel } from "~~/shared/utils/own-profiles";
import { avgPosition } from "~~/shared/utils/serp-position";
import type { CompareSitesDay } from "./compare-sites";
import {
  computeSerpMovement,
  matchKeywordCompetitors,
} from "./keyword-competitors";

/**
 * Pure shaping helpers relocated UNCHANGED from server/utils/serp-keywords.ts
 * (Task 5 of the sub-project 4 plan) — no database calls, so nothing here
 * needed to move to a repository. Kept together because every SERP
 * read-service composes with these.
 */

export function toItems(value: unknown): SerpResultItem[] {
  return Array.isArray(value) ? (value as SerpResultItem[]) : [];
}

export function toFeatures(value: unknown): SerpFeatureFlag[] {
  return Array.isArray(value) ? (value as SerpFeatureFlag[]) : [];
}

/**
 * Organic CTR-curve weights (rank 1-20) used for the visibility score, based
 * on published aggregate CTR studies (Advanced Web Ranking) — a page ranking
 * #1 captures the full 100% weight, #21+ captures 0. Ranks 11-20 carry a
 * small but non-zero weight: page-2 results do still get clicks, and folding
 * them to 0 made a project ranking entirely on page 2 read as "0.0%", which
 * looks broken rather than "barely visible".
 */
const VISIBILITY_WEIGHTS: Record<number, number> = {
  1: 100,
  2: 60,
  3: 40,
  4: 30,
  5: 22,
  6: 16,
  7: 12,
  8: 9,
  9: 7,
  10: 5,
  11: 2.5,
  12: 2.2,
  13: 1.9,
  14: 1.6,
  15: 1.4,
  16: 1.2,
  17: 1,
  18: 0.8,
  19: 0.7,
  20: 0.6,
};

function visibilityWeight(rank: number | null): number {
  if (rank === null) return 0;
  return VISIBILITY_WEIGHTS[rank] ?? 0;
}

export type VisibilityInput = { rank: number | null; volume: number | null };

export type VisibilityResult = {
  /** 0-100 CTR-weighted share of ranking potential captured. */
  score: number;
  /** true when `score` is search-volume-weighted; false = unweighted fallback. */
  weighted: boolean;
  /** count of keywords with known, positive search volume (the weighted basis). */
  keywordsWithVolume: number;
  totalKeywords: number;
};

/**
 * Volume-weighted CTR-curve visibility: `Σ(volume × ctrWeight(rank)) /
 * Σ(volume)`, restricted to keywords with known positive search volume — a
 * keyword with no volume data is excluded from both sums rather than
 * defaulted to a weight that would silently over- or under-count it. Falls
 * back to the unweighted per-keyword mean (and reports `weighted: false`)
 * only when NO tracked keyword has volume data, so the KPI never goes blank.
 */
export function visibilityScore(
  entries: readonly VisibilityInput[],
): VisibilityResult {
  return visibilityScoreFromWeights(
    entries.map((e) => ({
      weight: visibilityWeight(e.rank),
      volume: e.volume,
    })),
  );
}

/**
 * Mean CTR weight over a keyword's observed days (null rank = 0). A window
 * KPI must average the weights, not the ranks: a keyword alternating between
 * #3 and unranked averages to rank 3 (avgPosition drops nulls), and one
 * alternating between #5 and #40 averages to ~#22 and weight 0 — either way
 * the period figure stops matching the daily series it summarizes.
 */
export function meanVisibilityWeight(
  ranks: readonly (number | null)[],
): number {
  if (ranks.length === 0) return 0;
  return (
    ranks.reduce<number>((sum, rank) => sum + visibilityWeight(rank), 0) /
    ranks.length
  );
}

/** visibilityScore over precomputed per-keyword CTR weights (see meanVisibilityWeight). */
export function visibilityScoreFromWeights(
  entries: readonly { weight: number; volume: number | null }[],
): VisibilityResult {
  const totalKeywords = entries.length;
  if (totalKeywords === 0) {
    return {
      score: 0,
      weighted: false,
      keywordsWithVolume: 0,
      totalKeywords: 0,
    };
  }

  const withVolume = entries.filter(
    (e): e is { weight: number; volume: number } =>
      typeof e.volume === "number" && e.volume > 0,
  );
  if (withVolume.length > 0) {
    const totalVolume = withVolume.reduce((sum, e) => sum + e.volume, 0);
    const weightedSum = withVolume.reduce(
      (sum, e) => sum + e.weight * e.volume,
      0,
    );
    return {
      score: Math.round((weightedSum / totalVolume) * 10) / 10,
      weighted: true,
      keywordsWithVolume: withVolume.length,
      totalKeywords,
    };
  }

  const total = entries.reduce((sum, e) => sum + e.weight, 0);
  return {
    score: Math.round((total / totalKeywords) * 10) / 10,
    weighted: false,
    keywordsWithVolume: 0,
    totalKeywords,
  };
}

/**
 * Unweighted per-rank mean — used for the daily trend line, which (unlike
 * the headline KPI) has no per-day volume attribution available: the day
 * bucket only carries ranks, not which tracked keyword produced each one
 * (see getProjectSerpTrend). Same CTR curve, just not volume-weighted.
 */
export function unweightedVisibilityScore(
  ranks: readonly (number | null)[],
): number {
  return Math.round(meanVisibilityWeight(ranks) * 10) / 10;
}

/**
 * Own-domain URLs appearing more than once in a single day's SERP — the
 * concrete cannibalization signal: two of the project's own pages competing
 * for the same query. `ownItemForDomain` collapses to the single best rank,
 * so this reads `items` directly to see every own-domain hit. Returns `[]`
 * when there's no duplication (including when the domain isn't present at
 * all), never null, so callers can check `.length > 0`.
 */
export function ownDuplicateUrls(
  items: readonly SerpResultItem[],
  domain: string,
): string[] {
  const needle = domain.replace(/^www\./, "").toLowerCase();
  const urls = new Set<string>();
  for (const item of items) {
    const itemDomain = item.domain.replace(/^www\./, "").toLowerCase();
    if (itemDomain === needle || itemDomain.endsWith(`.${needle}`)) {
      urls.add(item.url);
    }
  }
  return urls.size > 1 ? [...urls] : [];
}

export function toFeatureItems(value: unknown): SerpFeatureItem[] {
  return Array.isArray(value) ? (value as SerpFeatureItem[]) : [];
}

/**
 * Per-feature ownership from the feature-item extraction added alongside
 * the payload-persistence work: "owned" when an entry in that feature's
 * block matches the project's own domain, "present" when the feature
 * exists but not with the own domain (or feature_items is empty — e.g. a
 * row measured before feature-item extraction existed, or a feature type
 * like related_searches that never gets item rows). Absent entirely = the
 * feature flag itself wasn't in that day's SERP.
 */
export type FeatureOwnershipMap = Partial<
  Record<SerpFeatureFlag, "owned" | "present">
>;

export function buildFeatureOwnership(
  featureItems: readonly SerpFeatureItem[],
  domain: string,
): FeatureOwnershipMap {
  const needle = domain.replace(/^www\./, "").toLowerCase();
  const map: FeatureOwnershipMap = {};
  for (const item of featureItems) {
    if (map[item.type] === "owned") continue;
    const itemDomain = item.domain?.replace(/^www\./, "").toLowerCase() ?? "";
    map[item.type] =
      itemDomain === needle || itemDomain.endsWith(`.${needle}`)
        ? "owned"
        : "present";
  }
  return map;
}

/**
 * Marks organic items that sit on one of the project's own third-party
 * profiles. Positions are not touched: `ownRank` stays the website's rank.
 */
export function annotateOwnProfiles(
  items: readonly SerpResultItem[],
  profiles: readonly string[],
): SerpResultItem[] {
  if (profiles.length === 0) return [...items];
  return items.map((item) => {
    const profile = findOwnProfile(item.url, profiles);
    return profile
      ? { ...item, ownProfile: { label: ownProfileLabel(profile) } }
      : item;
  });
}

export function buildSnapshotFromRanking(
  ranking: {
    date: string;
    items: unknown;
    features: unknown;
    featureItems?: unknown;
    aiOverviewSections?: unknown;
    fetchedAt: Date;
    seResultsCount?: number | null;
    checkUrl?: string | null;
    itemTypes?: readonly string[] | null;
    spellCorrection?: string | null;
    refinementChips?: readonly string[] | null;
  },
  domain: string,
  previous?: { date: string; items: unknown; fetchedAt: Date } | null,
  extras: {
    restoredFromWeb?: boolean;
    ownProfiles?: readonly string[];
  } = {},
): SerpSnapshot {
  // Own rank comes from the unannotated items: a profile never changes it.
  const rawItems = toItems(ranking.items);
  const items = annotateOwnProfiles(rawItems, extras.ownProfiles ?? []);
  const featureItems = toFeatureItems(ranking.featureItems);
  const itemTypes = ranking.itemTypes ?? [];
  const features = toFeatures(ranking.features);
  // Older rows have no paid feature items; item_types is the only ad signal.
  const adsPresent = features.includes("paid") || itemTypes.includes("paid");
  return {
    // The day the SERP represents, not when the row was last (re)fetched —
    // upsertRanking bumps fetchedAt to now on every conflict, including a
    // reprocess of an older day, so fetchedAt is not a stable "measured on"
    // value. date is unique per (serpKeywordId, date) and is the semantic
    // answer to "SERP on ...".
    measuredAt: ranking.date,
    ownDomain: domain,
    ownRank: ownRankForDomain(rawItems, domain),
    items,
    features:
      adsPresent && !features.includes("paid")
        ? [...features, "paid"]
        : features,
    featureItems,
    aiOverviewSections: Array.isArray(ranking.aiOverviewSections)
      ? (ranking.aiOverviewSections as SerpAiOverviewSection[])
      : [],
    featureOwnership: buildFeatureOwnership(featureItems, domain),
    previousMeasuredAt: previous?.date ?? null,
    previousItems: previous ? toItems(previous.items) : [],
    // Both require data this pure, DB-free function doesn't have (tracked
    // competitors, and the movement count derived from previousItems above);
    // the async caller (getTrackedKeywordSnapshot) fills them in. Left here
    // as valid defaults so this stays a complete SerpSnapshot on its own.
    competitors: [],
    movement: { entered: 0, left: 0 },
    comparedDepth: null,
    seResultsCount: ranking.seResultsCount ?? null,
    checkUrl: ranking.checkUrl ?? null,
    spellCorrection: ranking.spellCorrection ?? null,
    refinementChips: [...(ranking.refinementChips ?? [])],
    restoredFromWeb: extras.restoredFromWeb ?? false,
    adsPresent,
  };
}

export type RankHistoryRow = { date: string; rank: number | null };

export function aggregateRankHistory(rows: readonly RankHistoryRow[]) {
  const ranked = rows.filter(
    (r): r is { date: string; rank: number } => typeof r.rank === "number",
  );
  if (ranked.length === 0) {
    return {
      bestPosition: null,
      bestPositionDate: null,
      worstPosition: null,
      worstPositionDate: null,
      avgPosition: null,
      current: null,
      change: null,
      measuredDays: rows.length,
      foundDays: 0,
    };
  }

  const sorted = [...ranked].sort((a, b) => a.date.localeCompare(b.date));
  const current = sorted[sorted.length - 1]!.rank;
  const previous = sorted.length > 1 ? sorted[sorted.length - 2]!.rank : null;

  // Scan the date-sorted list so a repeated extreme reports the first day it
  // was reached, not an arbitrary one.
  let best = sorted[0]!;
  let worst = sorted[0]!;
  for (const row of sorted) {
    if (row.rank < best.rank) best = row;
    if (row.rank > worst.rank) worst = row;
  }

  return {
    bestPosition: best.rank,
    bestPositionDate: best.date,
    worstPosition: worst.rank,
    worstPositionDate: worst.date,
    avgPosition: avgPosition(ranked.map((r) => r.rank)).value,
    current,
    change: previous !== null ? previous - current : null,
    // One row is one measured day: serp_rankings is unique per keyword and date.
    measuredDays: rows.length,
    foundDays: ranked.length,
  };
}

export type RankHistoryDay = {
  date: string;
  rank: number | null;
  items: readonly SerpResultItem[];
  featureCount: number;
  /** The list ended early without the own page; `rank` is null then. */
  unknown?: boolean;
  /** The list ended early, with or without the own page. */
  short?: boolean;
  checkedDepth?: number | null;
  /** Copied onto the point as is; the rolling windows never read it. */
  compareSites?: CompareSitesDay;
};

export type RankHistoryInput = {
  days: readonly RankHistoryDay[];
  clicksByDate: ReadonlyMap<string, number>;
  trackedCompetitors: readonly { domain: string; label: string | null }[];
  /** Keyed by `YYYY-MM`. */
  volumeByMonth: ReadonlyMap<string, number>;
  /**
   * The keyword's headline search volume, used for days whose month is absent
   * from `volumeByMonth`. DataForSEO's monthly breakdown lags the current
   * month, and this is the same number the KPI tile shows.
   */
  fallbackSearchVolume?: number | null;
  windowSize?: number;
  /**
   * Drops points before this date from the result, after they have served as
   * warm-up for the rolling windows and the first day's movement. Callers
   * fetch `windowSize - 1` days of lead-in and pass the range start here.
   */
  fromDate?: string;
};

/**
 * Turns one measured day per entry into the full chart series.
 *
 * SERP is the backbone: every measured day gets a point. Everything that can
 * only be absent — GSC clicks, a month without volume, the first day's
 * movement, an incomplete rolling window — stays null rather than becoming 0.
 */
export function buildRankHistoryPoints(
  input: RankHistoryInput,
): RankHistoryPoint[] {
  const { days, clicksByDate, trackedCompetitors, volumeByMonth } = input;

  const rollingByDate = buildRollingRankWindowsByDate(
    days,
    input.windowSize ?? ROLLING_RANK_WINDOW_DAYS,
  );

  const points = days.map((day, index) => {
    const previous = index > 0 ? days[index - 1] : null;
    // Two lists compare only as far as both were checked. No recorded depth
    // is the whole list; nothing checked is nothing to compare.
    const depth = previous
      ? Math.min(
          previous.checkedDepth ?? Number.POSITIVE_INFINITY,
          day.checkedDepth ?? Number.POSITIVE_INFINITY,
        )
      : 0;
    const movement =
      previous && depth > 0
        ? computeSerpMovement(day.items, previous.items, depth)
        : null;

    // ownRank and the average-position map feed only fields this count does
    // not read, so a null rank and an empty map are correct inputs here.
    const competitors = matchKeywordCompetitors(
      trackedCompetitors,
      day.items,
      null,
      new Map(),
    );

    const ranked = competitors.flatMap((competitor) =>
      competitor.rank === null
        ? []
        : [
            {
              domain: competitor.domain,
              label: competitor.label,
              rank: competitor.rank,
            },
          ],
    );

    const window = rollingByDate.get(day.date) ?? EMPTY_WINDOW;

    return {
      date: day.date,
      exactRank: day.rank,
      rankUnknown: day.unknown ?? false,
      listShort: day.short ?? false,
      checkedDepth: day.checkedDepth ?? null,
      gscClicks: clicksByDate.has(day.date)
        ? clicksByDate.get(day.date)!
        : null,
      competitorsPresent: ranked.length,
      serpMovement: movement ? movement.entered + movement.left : null,
      featureCount: day.featureCount,
      searchVolume:
        volumeByMonth.get(day.date.slice(0, 7)) ??
        input.fallbackSearchVolume ??
        null,
      avgRankRolling: window.avg,
      bestRankRolling: window.best,
      worstRankRolling: window.worst,
      rankRangeRolling: window.range,
      compareSitesOnPage: day.compareSites?.onPage ?? null,
      compareSitesBlockPosition: day.compareSites?.blockPosition ?? null,
      compareSitesOwnPosition: day.compareSites?.ownPosition ?? null,
      /* No key at all without tracked competitors: there is nothing to say. */
      ...(trackedCompetitors.length > 0 ? { competitorRanks: ranked } : {}),
    };
  });

  const fromDate = input.fromDate;
  return fromDate ? points.filter((point) => point.date >= fromDate) : points;
}

/**
 * Densifies `days` (one entry per SERP measurement, sparse under any cadence
 * slower than daily) into one slot per calendar day before windowing, then
 * maps the per-day result back onto each measured date.
 *
 * rollingRankWindows walks its input by array position, so feeding it the
 * sparse per-measurement array would treat 7 consecutive MEASUREMENTS as "7
 * days" — for the default `medium` fetch cadence (roughly one fetch a week)
 * that is closer to 7 weeks, and the window would rarely fill within a
 * typical viewing range. Filling the calendar gaps with `null` first means a
 * day with no measurement voids the window exactly like an unranked day
 * already does, and "7 Tage" in the UI stays true regardless of fetch
 * cadence.
 */
function buildRollingRankWindowsByDate(
  days: readonly RankHistoryDay[],
  windowSize: number,
): ReadonlyMap<string, RollingRankWindow> {
  const byDate = new Map<string, number | null>();
  for (const day of days) byDate.set(day.date, day.rank);

  const first = days[0]?.date;
  const last = days[days.length - 1]?.date;
  if (!first || !last) return new Map();

  const denseDates: string[] = [];
  for (let cursor = first; cursor <= last; cursor = addDaysIso(cursor, 1)) {
    denseDates.push(cursor);
  }

  const denseRanks = denseDates.map((date) => byDate.get(date) ?? null);
  const windows = rollingRankWindows(denseRanks, windowSize);

  const result = new Map<string, RollingRankWindow>();
  denseDates.forEach((date, index) => {
    result.set(date, windows[index] ?? EMPTY_WINDOW);
  });
  return result;
}

/** Days in the rolling window behind the aggregate KPI tiles. Fixed rather
 * than configurable: there is no UI that sets it, and a query parameter no
 * caller varies is contract weight for nothing. */
export const ROLLING_RANK_WINDOW_DAYS = 7;

export type RollingRankWindow = {
  avg: number | null;
  best: number | null;
  worst: number | null;
  range: number | null;
};

const EMPTY_WINDOW: RollingRankWindow = {
  avg: null,
  best: null,
  worst: null,
  range: null,
};

/**
 * Trailing rolling statistics over a rank series, one entry per input day.
 *
 * A window reports values only when it holds `windowSize` consecutive days
 * that all ranked. An incomplete window — too early in the range, or holding
 * a day where the domain did not rank at all — reports null across the board
 * rather than averaging over whatever happened to be there: a mean over four
 * days and a mean over seven are not the same measurement, and a chart cannot
 * tell them apart.
 */
export function rollingRankWindows(
  ranks: readonly (number | null)[],
  windowSize: number = ROLLING_RANK_WINDOW_DAYS,
): RollingRankWindow[] {
  return ranks.map((_, index) => {
    if (index + 1 < windowSize) return { ...EMPTY_WINDOW };

    const window = ranks.slice(index + 1 - windowSize, index + 1);
    if (window.some((rank) => typeof rank !== "number")) {
      return { ...EMPTY_WINDOW };
    }

    const values = window as number[];
    const best = Math.min(...values);
    const worst = Math.max(...values);
    const total = values.reduce((sum, rank) => sum + rank, 0);

    return {
      avg: Math.round((total / values.length) * 10) / 10,
      best,
      worst,
      range: worst - best,
    };
  });
}

/**
 * Indexes DataForSEO's monthly_searches array by `YYYY-MM`.
 *
 * The column lives on keyword_search_volume, keyed by the
 * (normalizedKeyword, locationCode, languageCode) unit — not on the tracked
 * keyword. Rows written before the field existed have it null.
 */
export function monthlySearchesByMonth(value: unknown): Map<string, number> {
  const byMonth = new Map<string, number>();
  if (!Array.isArray(value)) return byMonth;

  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) continue;
    const { year, month, searchVolume } = entry as Record<string, unknown>;
    if (typeof year !== "number" || typeof month !== "number") continue;
    if (typeof searchVolume !== "number") continue;

    byMonth.set(`${year}-${String(month).padStart(2, "0")}`, searchVolume);
  }

  return byMonth;
}

/**
 * The latest `limit` months of DataForSEO's monthly_searches array, oldest
 * first. Unlike `monthlySearchesByMonth` this keeps months whose volume is
 * null (Google reports none), so the series has no silent holes. Malformed
 * entries are skipped; anything but an array yields `[]`.
 */
export function latestMonthlySearches(
  value: unknown,
  limit = 12,
): { year: number; month: number; searchVolume: number | null }[] {
  if (!Array.isArray(value)) return [];
  const months: { year: number; month: number; searchVolume: number | null }[] =
    [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) continue;
    const { year, month, searchVolume } = entry as Record<string, unknown>;
    if (typeof year !== "number" || typeof month !== "number") continue;
    months.push({
      year,
      month,
      searchVolume: typeof searchVolume === "number" ? searchVolume : null,
    });
  }
  months.sort((a, b) => a.year - b.year || a.month - b.month);
  return months.slice(-limit);
}

/** DataForSEO's LOW|MEDIUM|HIGH label, case-insensitive; null for anything else. */
export function normalizeCompetition(
  value: unknown,
): "LOW" | "MEDIUM" | "HIGH" | null {
  if (typeof value !== "string") return null;
  const upper = value.trim().toUpperCase();
  return upper === "LOW" || upper === "MEDIUM" || upper === "HIGH"
    ? upper
    : null;
}
