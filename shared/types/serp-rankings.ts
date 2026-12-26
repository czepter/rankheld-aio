import type { SerpKeywordDevice } from "../utils/serp-keyword-normalize";
import type { SerpFetchFrequency } from "../utils/serp-fetch-frequency";
import type { DaySpan } from "../utils/day-span";
import type { RankMovement } from "../utils/rank-movement";

/**
 * DTOs for the SERP rank tracker (Phase 0/1). Shared between server API handlers
 * and the Nuxt frontend so the tracked-keyword list, rankings table and keyword
 * detail all agree on shape.
 */

export type SerpFeatureFlag =
  | "featured_snippet"
  | "people_also_ask"
  | "local_pack"
  | "map"
  | "knowledge_graph"
  | "images"
  | "video"
  | "shopping"
  | "top_stories"
  | "related_searches"
  | "ai_overview"
  | "sitelinks"
  | "compare_sites"
  | "paid";

export type SerpSitelink = {
  title: string;
  url: string;
};

export type SerpResultItem = {
  rank: number;
  url: string;
  domain: string;
  title: string;
  /** Snippet text. Absent on rows fetched before this was captured. */
  description?: string | null;
  breadcrumb?: string | null;
  /** Absolute position including non-organic blocks; `rank` is the organic-only rank_group. */
  rankAbsolute?: number | null;
  isFeaturedSnippet?: boolean;
  highlighted?: string[];
  /** Sitelinks under this result, if any — presence also drives the "sitelinks" feature flag. */
  links?: SerpSitelink[];
  /** Set by the snapshot service when this organic result sits on one of the project's own third-party profiles (e.g. instagram.com/brand). `ownRank` is never affected by it. */
  ownProfile?: { label: string } | null;
};

/**
 * One entry from a non-organic SERP feature block (local pack, images, PAA,
 * AI overview citations, etc.), captured with position + owner where
 * DataForSEO provides one. `rank` is the position within its own block (or
 * citation index for `ai_overview`), not the page's organic rank. Rows
 * fetched before this was added have an empty featureItems array — presence
 * of the feature type is still available via `features`.
 */
export type SerpPaaSource = {
  domain: string | null;
  url: string | null;
  title: string | null;
  description: string | null;
  featuredTitle: string | null;
};

export type SerpFeatureItem = {
  type: SerpFeatureFlag;
  rank: number | null;
  domain: string | null;
  url: string | null;
  title: string | null;
  /** The block's absolute position on the page, distinct from `rank` which is
   * the item's index inside its own block. Null on rows measured before this
   * was captured. Exception: local_pack businesses have no wrapper block, so
   * `rank` there is the business's position within the pack (its
   * `rank_group`) and `blockRankAbsolute` is that same business's own
   * absolute page position, not a shared parent block's value. */
  blockRankAbsolute: number | null;
  /** Google rating. In practice only populated for local_pack entries —
   * DataForSEO doesn't document this field for the other feature types we
   * extract. Both-or-nothing: a rating without a vote count isn't a usable
   * signal. */
  rating: { value: number; votesCount: number } | null;
  /** In practice only populated for local_pack entries — DataForSEO doesn't
   * document this field for the other feature types we extract. */
  phone: string | null;
  /** Google-defined client id, usable with the Google Reviews API. In
   * practice only populated for local_pack entries — DataForSEO doesn't
   * document this field for the other feature types we extract. */
  cid: string | null;
  /** The raw source label of a compare_sites entry (a hostname, possibly
   * truncated, or a note that there is no website). Only compare_sites items
   * carry the key, and rows measured before it was captured lack it. Stored
   * as data, never rendered. */
  source?: string | null;
  /** The question text of a people_also_ask entry. Absent on other types and
   * on rows parsed before it was captured. For related_searches the query
   * text is carried in `title`. */
  question?: string | null;
  /** On people_also_ask entries: the answer text Google showed for the
   * question. Only present when the question was opened (click depth above 0)
   * and on rows parsed after it was captured. */
  description?: string | null;
  /** On people_also_ask entries: the headline Google puts above the answer. */
  featuredTitle?: string | null;
  /** On people_also_ask entries: answering pages beyond the first, whose
   * domain, url and title sit in the item itself. */
  otherSources?: SerpPaaSource[];
  /** On ai_overview citations: the text of the cited page the answer was built
   * from. Absent on other types, on rows parsed before it was captured and
   * when the provider sent none. */
  passage?: string | null;
};

/** One part of an AI overview's answer and the pages it names for it. */
export type SerpAiOverviewSection = {
  title: string | null;
  text: string;
  sourceUrls: string[];
};

/** Per-keyword competitor rollup carried on the tracked-keywords listing. */
export type TrackedKeywordCompetitorSummary = {
  top: {
    domain: string;
    label: string | null;
    rank: number;
    placesAhead: number | null;
    /** Whether this exact domain already stood ahead of us on the previous measured day. Null when the comparison cannot be stated — no previous measurement, or we were unranked then — which is what separates "was overtaken last night" from "has been ahead all along". */
    wasAhead: boolean | null;
  } | null;
  ahead: number;
  onSerp: number;
  tracked: number;
};

export type TrackedKeywordDto = {
  id: string;
  keyword: string;
  /** Day this keyword was added to an already running tracking (ISO); null for the ones of the project's first day. */
  addedOn: string | null;
  device: SerpKeywordDevice;
  locationCode: number;
  /** Full cached name, e.g. "Jena,Thuringia,Germany"; null for a code the location cache does not hold. */
  locationName: string | null;
  languageCode: string;
  source: "manual" | "gsc";
  targetPageUrl: string | null;
  active: boolean;
  fetchFrequency: SerpFetchFrequency;
  /** This project's own choice; never the mode resolved across projects. */
  /** null until the first measurement postback lands. */
  position: number | null;
  /** rank on the previous measured day, null when unranked then (or pending). Carried explicitly because `position + change` cannot reconstruct it once either day is unranked — which is exactly the lost/recovered case. */
  previousPosition: number | null;
  /**
   * The current list does not count as measured (`listCoverage`: it ended
   * before the measurement depth and before Platz 30, or has a hole) and the
   * own page is not in it: the position is unknown, not lost (RANKH-115,
   * RANKH-169). `position` is null then, and `change` compares nothing.
   */
  positionUnknown: boolean;
  /** Depth the current list was checked to; null when pending or not recorded. */
  checkedDepth: number | null;
  /** signed change vs the previous measured day with a known position (positive = improved). */
  change: number | null;
  /**
   * Moved against the same previous day, including leaving or entering a
   * complete list ("4 → 30+", RANKH-148); null without a movement. `change`
   * stays null for those two: no difference is made up.
   */
  movement: RankMovement | null;
  /** The measured day (ISO) `position` and `change` come from; null when pending. */
  measuredOn: string | null;
  features: SerpFeatureFlag[];
  searchVolume: number | null;
  lastMeasuredAt: string | null;
  /** true between "added" and the first measurement — drives the pending state. */
  pending: boolean;
  /** URL of the page actually ranking today, null if unranked/pending. */
  rankingUrl: string | null;
  /** Title of the own result that ranks today; null when unranked or pending. */
  rankingTitle: string | null;
  /** Project page the ranking URL resolves to (canonical, www/slash-tolerant); null when no page row matches. Render this, not the raw URL. */
  rankingPage: { id: string; url: string; title: string | null } | null;
  /** Tracked competitors on this keyword's SERP. `top` is null whenever none is listed — the normal case below ~50% competitor coverage. */
  competitors: TrackedKeywordCompetitorSummary;
  /** Other own-domain URLs also present in today's SERP alongside rankingUrl — a cannibalization signal. Empty when there's no duplication. */
  cannibalizationUrls: string[];
  /** resolved group cuid (manual pin OR rule match), null if ungrouped. */
  groupId: string | null;
  /** resolved group name, mirrors groupId; null if ungrouped. */
  groupName: string | null;
  /** true if groupId comes from a manual pin (tracked_keywords.group_id), false if rule-matched or ungrouped. */
  groupIsManual: boolean;
};

export type TrackedKeywordListResponse = {
  keywords: TrackedKeywordDto[];
  /** The depth the project measures at: "Rang 11–{measurementDepth}". */
  measurementDepth: number;
};

export type CreateTrackedKeywordsRequest = {
  keywords: string[];
  device?: SerpKeywordDevice;
  locationCode?: number;
  languageCode?: string;
  fetchFrequency?: SerpFetchFrequency;
  /**
   * The most the caller agrees to pay for the first measurement, normally the
   * `estimate.maxUsd` it was shown. Above it the request is refused (422
   * `cost_above_max`) and nothing is created.
   */
  maxCostUsd?: number;
};

export type CreateTrackedKeywordsResponse = {
  created: number;
  skipped: number;
  keywords: TrackedKeywordDto[];
};

export type RankBucket = "top3" | "top10" | "top100" | "unranked";

export type RankingsSummary = {
  trackedCount: number;
  /** tracked keywords with a measured, non-null position (subset of trackedCount). */
  rankingCount: number;
  avgPosition: number | null;
  top3: number;
  top10: number;
  improved: number;
  declined: number;
  /** The measured days of the keywords counted as improved or declined; null without one. */
  movedOn: DaySpan | null;
  /** count of distinct ranking pages placed top3/top10 (a page can carry several keywords). */
  pagesTop3: number;
  pagesTop10: number;
  /** 0-100 CTR-weighted share of ranking potential captured across all tracked keywords. */
  visibilityScore: number;
  /** true when visibilityScore is search-volume-weighted; false = unweighted fallback (no tracked keyword has volume data). */
  visibilityWeighted: boolean;
  /** count of tracked keywords with known search-volume data (the weighted basis, subset of trackedCount). */
  visibilityKeywordsWithVolume: number;
};

export type RankingsListResponse = {
  summary: RankingsSummary;
  keywords: TrackedKeywordDto[];
};

export type KeywordRankingDetail = {
  id: string;
  keyword: string;
  /**
   * UTC days in the selected range on which a spend limit kept this keyword
   * from being checked for the project ("skipped: spend limit"). Days only:
   * the rank of such a day is never part of the response.
   */
  spendLimitedDays: string[];
  device: SerpKeywordDevice;
  locationCode: number;
  languageCode: string;
  targetPageUrl: string | null;
  active: boolean;
  /** resolved group cuid (manual pin OR rule match), null if ungrouped. */
  groupId: string | null;
  /** resolved group name, mirrors groupId; null if ungrouped. */
  groupName: string | null;
  /** true if groupId comes from a manual pin rather than a rule match. */
  groupIsManual: boolean;
  fetchFrequency: SerpFetchFrequency;
  /** This project's own choice; never the mode resolved across projects. */
  /** current exact rank, null if not found, unknown or not yet measured. */
  position: number | null;
  /** See `TrackedKeywordDto.positionUnknown` (RANKH-115). */
  positionUnknown: boolean;
  /** Depth the latest list was checked to; null when pending or not recorded. */
  checkedDepth: number | null;
  bestPosition: number | null;
  /** ISO date (YYYY-MM-DD) the best position was first reached within the selected range. */
  bestPositionDate: string | null;
  worstPosition: number | null;
  /** ISO date (YYYY-MM-DD) the worst position was first reached within the selected range. */
  worstPositionDate: string | null;
  /** mean over the selected date range (avgPosition/best/worst/avgPositionDelta all scope to it — position/features/lastMeasuredAt stay "true latest" regardless). */
  avgPosition: number | null;
  /** current window's avgPosition minus the comparison window's — same current-minus-previous convention as GSC's positionDelta; negative = improved. */
  avgPositionDelta: number | null;
  /** days with a measurement within the selected date range. */
  measuredDays: number;
  /** days within the selected date range on which a rank was found; the basis of avgPosition/best/worst. */
  foundDays: number;
  change: number | null;
  features: SerpFeatureFlag[];
  searchVolume: number | null;
  /** Google Ads cost per click for the keyword unit; null when unknown. */
  cpc: number | null;
  /** Lower and upper bid for a place on page one; null when unknown. */
  lowTopOfPageBid: number | null;
  highTopOfPageBid: number | null;
  /** Competition among advertisers, 0 to 100; null when unknown. */
  competitionIndex: number | null;
  /** Google Ads competition label; null when unknown. */
  competition: "LOW" | "MEDIUM" | "HIGH" | null;
  /** Latest 12 months of search volume, oldest first; empty when none stored. */
  monthlySearches: {
    year: number;
    month: number;
    searchVolume: number | null;
  }[];
  /** AI overview presence over the selected window, same semantics as `compareSites`: days measured, days with the block, days where an ai_overview citation is the own domain. */
  aiOverview: {
    measuredDays: number;
    onPageDays: number;
    ownDays: number;
    /** Days each cited domain (without www) was among the sources. */
    sourceDays: Record<string, number>;
  };
  /** GSC average position for the matching normalized query. Always covers the last 28 days up to today, independent of the selected date range; null if no GSC match. */
  gscAvgPosition: number | null;
  /** GSC clicks over the last 28 days, null if no GSC match. */
  gscClicks: number | null;
  gscClicksChangePercent: number | null;
  lastMeasuredAt: string | null;
  pending: boolean;
  /** Presence in the similar-sites block (`compare_sites`). A spot in that
   * block is not a ranking and never feeds any position field above. */
  compareSites: {
    /** Measured days in the selected window. */
    measuredDays: number;
    /** Of those, days with the block on the page. */
    onPageDays: number;
    /** Of those, days with the own domain in the block. */
    ownDays: number;
    /** From the true latest measurement, like `features`; null when there is
     * no measurement or the latest one has no block. */
    latest: {
      /** The block's page position, null when unknown. */
      blockPosition: number | null;
      /** The own spot inside the block, null when not in it. */
      ownPosition: number | null;
      /** The own entry's link, stored unmodified. */
      url: string | null;
    } | null;
  };
};

export type RankHistoryPoint = {
  date: string;
  /** null on days with no measurement (should not happen once tracking starts). */
  exactRank: number | null;
  /**
   * The day's list does not count as measured (see `positionUnknown`) and
   * lacks the own page: `exactRank` is null because the position is unknown,
   * not because the page was not found (RANKH-115).
   */
  rankUnknown: boolean;
  /**
   * The day's list does not count as measured (see `positionUnknown`). A
   * tracked competitor missing from it then has an unknown place, not "not
   * found".
   */
  listShort?: boolean;
  /** Depth the day's list was checked to; null when not recorded. */
  checkedDepth: number | null;
  /** null on days with no GSC data — never 0, so charts must not interpolate. */
  gscClicks: number | null;
  /** Tracked competitors that stood on this SERP that day. */
  competitorsPresent: number | null;
  /** entered + left versus the previous measured day. Null on the first day
   * of the range, which has no predecessor inside the query. */
  serpMovement: number | null;
  /** SERP features present that day. */
  featureCount: number | null;
  /** Search volume of this day's month, spread across its days. Null for
   * months with no keyword_search_volume entry. */
  searchVolume: number | null;
  /** Trailing 7-day rank statistics. All null until the window is complete. */
  avgRankRolling: number | null;
  bestRankRolling: number | null;
  worstRankRolling: number | null;
  rankRangeRolling: number | null;
  /** Similar-sites block that day; null when there is no measurement. Never
   * part of exactRank or the rolling values. */
  compareSitesOnPage: boolean | null;
  /** The block's page position, null without a block or when unknown. */
  compareSitesBlockPosition: number | null;
  /** The own spot inside the block, null when not in it. */
  compareSitesOwnPosition: number | null;
  /** The tracked competitors that stood on this SERP that day, with their
   * best rank. Absent when the project tracks no competitors. */
  competitorRanks?: { domain: string; label: string | null; rank: number }[];
};

export type RankHistoryResponse = {
  history: RankHistoryPoint[];
  /**
   * UTC days in the range on which a spend limit kept this keyword from being
   * checked for the project ("skipped: spend limit"). Days only: the rank of
   * such a day is never part of the response.
   */
  spendLimitedDays: string[];
};

export type SerpTrendPoint = {
  date: string;
  /**
   * Count of tracked keywords with a USABLE observation on this day: a complete
   * measurement, a partial one that found the domain, or pre-diagnostics
   * history. Keywords whose measurement failed/was cut short without a hit are
   * not "measured" — they are in `incompleteCount`.
   */
  trackedCount: number;
  /**
   * Measured keywords that actually ranked that day (subset of trackedCount).
   * `null` on a day where at least one keyword's result is unknown
   * (`unknownCount > 0`): the sum is not comparable to its neighbours, so the
   * chart draws a gap instead of a phantom drop to a lower number.
   */
  rankingCount: number | null;
  /** average own-domain rank across ranked keywords, null if none ranked or on a gap day. */
  avgPosition: number | null;
  /** Count metrics below are `null` on a gap day, same reason as rankingCount. */
  top1: number | null;
  top3: number | null;
  top10: number | null;
  /** distinct ranking pages placed top3/top10 that day. */
  pagesTop3: number | null;
  pagesTop10: number | null;
  /** 0-100 CTR-weighted visibility score for that day; null on a gap day. */
  visibilityScore: number | null;
  /** Keywords with any measurement row that day (valid or not) — the "m". */
  unitCount: number;
  /** Keywords whose measurement was partial, failed or empty — the "n". */
  incompleteCount: number;
  /** Keywords whose own-domain position is UNKNOWN that day. */
  unknownCount: number;
  /** Shallowest gapless depth among diagnosed measurements; null if none. */
  measuredDepth: number | null;
};

/**
 * Why the figures of a day are unknown (RANKH-160): the kind of outcome that
 * left a keyword's position open, never a text. A day the figures exist for
 * has none; a day without figures has at least one.
 *
 * - `shortList`: the list ended before the measurement depth and before
 *   Platz 30 (RANKH-169), or has a hole, without the domain; `checkedDepth` says how far it went (null when not recorded).
 * - `missed`: the measurement never ran (no provider task).
 * - `failed`: it ran and failed.
 * - `empty`: it returned no result list.
 */
export type SerpGapReasonKind = "shortList" | "missed" | "failed" | "empty";

export type SerpGapReason = {
  kind: SerpGapReasonKind;
  /** Keywords this outcome left unknown on the day. */
  count: number;
  /** `shortList` only: the deepest position the list covers. */
  checkedDepth: number | null;
  /** The day the deciding measurement ran, when carried onto a later day. */
  measuredOn: string | null;
  /**
   * Whose position is unknown: the own domain's, or, in a competitor's
   * series, the competitor's own.
   */
  of: "own" | "competitor";
};

/** The reasons of one day without figures. */
export type SerpGapDay = { date: string; reasons: SerpGapReason[] };

export type SerpWindowSummary = {
  trackedCount: number;
  rankedCount: number;
  avgPosition: number | null;
  /** Null when the window holds no complete day. */
  visibilityScore: number | null;
  visibilityWeighted: boolean;
  visibilityKeywordsWithVolume: number;
  /** population stddev of the window's daily avgPosition series; null with fewer than 2 measured days. */
  volatility: number | null;
};

export type SerpComparisonDeltas = {
  /** current - previous; negative = improved (lower rank number is better). */
  avgPositionDelta: number | null;
  /** current - previous; positive = improved (higher visibility is better). */
  visibilityScoreDelta: number | null;
  /**
   * current - previous, between the last day of each window whose count is
   * comparable (no unknown keywords). null when either window has no such day.
   */
  rankingCountDelta: number | null;
  /**
   * current - previous daily (unweighted) visibility, between the last day of
   * each window that has one — the KPI tile shows that latest day, matching
   * the chart. visibilityScoreDelta stays the period figure (emails).
   */
  latestVisibilityDelta: number | null;
  /**
   * current - previous average position of the last complete day of each
   * window; avgPositionDelta compares the period averages.
   */
  latestAvgPositionDelta: number | null;
  /** current - previous, last comparable day of each window. */
  top1Delta: number | null;
  top3Delta: number | null;
  top10Delta: number | null;
  pagesTop10Delta: number | null;
};

/**
 * Rank distribution as of one measured day — NOT a window aggregate. Every
 * active tracked keyword lands in exactly one bucket; `unranked` holds both
 * "measured but our domain is not in the top 100" and "not measured that
 * day", because from the dashboard's point of view neither is a ranking.
 */
export type SerpRankBuckets = {
  top1: number;
  top2to3: number;
  top4to10: number;
  top11to20: number;
  top21to50: number;
  top51to100: number;
  unranked: number;
};

export type SerpLatestDayBreakdown = {
  /** The newest complete day; null when the requested window holds none. */
  measuredOn: string | null;
  rankBuckets: SerpRankBuckets;
  /** Tracked keywords whose SERP showed the feature on `measuredOn`. Absent key = zero. */
  featureCounts: Partial<Record<SerpFeatureFlag, number>>;
  /**
   * The day's `measuredDepth`: how far its shallowest list was checked, so
   * "not in the top {depth}" holds for every keyword (RANKH-169). Null without
   * a day or a recorded depth.
   */
  measuredDepth?: number | null;
};

export type SerpTrendResponse = {
  trend: SerpTrendPoint[];
  summary: SerpWindowSummary;
  comparisonSummary: SerpWindowSummary;
  deltas: SerpComparisonDeltas;
  /**
   * Latest-day snapshot living beside the window-scoped `summary`. The two
   * scopes differ on purpose — the UI must label this one "Stand <Datum>"
   * rather than presenting it as part of the selected period.
   */
  latestDay: SerpLatestDayBreakdown;
  /** The depth the project measures at; the labels name no position past it. */
  measurementDepth: number;
};

/** One tracked competitor paired with its position on a single keyword's SERP. */
export type KeywordCompetitor = {
  domain: string;
  label: string | null;
  /** position on this SERP, null when the competitor doesn't rank here */
  rank: number | null;
  /** project-wide average from the competitors summary, null when unknown */
  avgPosition: number | null;
  /** positive = this many places ahead of the own result; null when either side is unranked */
  placesAhead: number | null;
  /** Set when the list ended early without this competitor (RANKH-136). */
  positionUnknown?: boolean;
  /** How far that list was checked; only with `positionUnknown`. */
  checkedDepth?: number | null;
};

/** URLs that entered/left a SERP since the previous measured day. */
export type SerpMovement = { entered: number; left: number };

export type SerpSnapshot = {
  measuredAt: string;
  ownDomain: string;
  ownRank: number | null;
  items: SerpResultItem[];
  features: SerpFeatureFlag[];
  /** Non-organic feature-block entries with position + owner, see SerpFeatureItem. */
  featureItems: SerpFeatureItem[];
  /** The day's AI overview answer; empty without one, or for rows measured
   * before the text was stored. */
  aiOverviewSections: SerpAiOverviewSection[];
  /** Per-feature ownership derived from featureItems; a flag absent here just means no item-level data (older row or an itemless feature type), not "not owned". */
  featureOwnership: Partial<Record<SerpFeatureFlag, "owned" | "present">>;
  /** null when there's no earlier measured day to diff against. */
  previousMeasuredAt: string | null;
  previousItems: SerpResultItem[];
  /** Tracked competitors paired with their position on this SERP; entries with a null rank don't rank here. */
  competitors: KeywordCompetitor[];
  /** URLs that entered/left since previousMeasuredAt. Both 0 when there is no previous day. */
  movement: SerpMovement;
  /**
   * How far both compared lists were checked; null without a limit. A result
   * below it is not "new" since the previous measurement.
   */
  comparedDepth: number | null;
  /** serp_rankings.se_results_count: Google's estimated result count. */
  seResultsCount: number | null;
  /** serp_rankings.check_url: the Google URL DataForSEO checked. */
  checkUrl: string | null;
  /** serp_rankings.spell_correction: the corrected query, if Google applied one. */
  spellCorrection: string | null;
  /** serp_rankings.refinement_chips: Google's refinement chips. */
  refinementChips: string[];
  /** The day's result was restored from Google's Web mode after a poisoned first answer (serp_measurements.restored_from_web). False when there is no measurement row. */
  restoredFromWeb: boolean;
  /** Ads were on the page: features include "paid" or the stored item_types do (older rows only have the latter). */
  adsPresent: boolean;
};
