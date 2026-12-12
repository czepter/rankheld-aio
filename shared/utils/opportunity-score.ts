/**
 * Page-level search opportunities (RANKH-66): which pages repay work most,
 * judged by demand (impressions on queries that rank just behind page one),
 * business value (what visitors do after the click) and reachability (how
 * close to the top of the results those queries already are).
 *
 * This is a separate view from the striking-distance list of queries
 * (`striking-distance.ts`). It has its own band, which starts at position 4
 * (the first position below the podium) rather than 5, and the striking
 * distance constants stay untouched.
 */

/** Lower edge of the candidate band, inclusive and unrounded. */
export const OPPORTUNITY_MIN_POSITION = 4;
/** Upper edge of the candidate band, inclusive and unrounded. */
export const OPPORTUNITY_MAX_POSITION = 20;
/** Impressions a (query, page) pair needs in the window to be a candidate. */
export const OPPORTUNITY_MIN_IMPRESSIONS = 10;

/**
 * The same 28-day window as striking distance, ending on the newest day with
 * Search Console data.
 */
export const OPPORTUNITY_WINDOW_DAYS = 28;

/** Sessions a page needs before its engagement rate counts as a value. */
export const OPPORTUNITY_MIN_SESSIONS_FOR_RATE = 10;

/** Queries listed per page (the page's candidate queries with most impressions). */
export const OPPORTUNITY_TOP_QUERIES = 5;

/** Weights of the three parts; they sum to 1. */
export const OPPORTUNITY_WEIGHTS = {
  demand: 0.5,
  value: 0.3,
  reach: 0.2,
} as const;

/** Default and maximum page size of the list, route and MCP tool alike. */
export const OPPORTUNITY_DEFAULT_LIMIT = 50;
export const OPPORTUNITY_MAX_LIMIT = 100;

/**
 * `key_events`: the page's key events (conversions) in the window.
 * `engagement_rate`: the fallback for a project that has none in the window.
 * `visits`: for a source that measures neither. One basis per project, never
 * mixed inside one ranking.
 */
export type OpportunityValueBasis = "key_events" | "engagement_rate" | "visits";

export type OpportunityQuery = {
  query: string;
  impressions: number;
  clicks: number;
  position: number;
};

/** One candidate page with the raw values that feed the score. */
export type OpportunityCandidate = {
  pageUrl: string;
  /** Sum of impressions of the page's candidate pairs. */
  demandImpressions: number;
  /** Impression-weighted mean position of those pairs. */
  avgPosition: number;
  /** Number of candidate (query, page) pairs of the page. */
  candidateQueries: number;
  /**
   * The page's landing-page rows summed over the window, or null when no row
   * of the analytics archive belongs to it.
   */
  landing: OpportunityLandingTotals | null;
};

export type OpportunityLandingTotals = {
  sessions: number;
  /** Null when the source does not measure it. */
  engagedSessions: number | null;
  keyEvents: number | null;
};

/**
 * Why a page has no business value: no analytics row belongs to its URL, or
 * (engagement-rate fallback only) its landing page had too few sessions for a
 * rate to mean anything.
 */
export type OpportunityValueMissingReason =
  "no_landing_page" | "too_few_sessions";

export type ScoredOpportunity = OpportunityCandidate & {
  /**
   * Business value in the project's basis: key events, or the engagement
   * rate. Null when the page has no matched landing-page row (or too few
   * sessions for the rate).
   */
  valueRaw: number | null;
  /** Null while the value is present. */
  valueMissingReason: OpportunityValueMissingReason | null;
  /** Raw reachability, 1.0 at position 4 and 0.06 at position 20. */
  reachRaw: number;
  demandPct: number;
  /** Null when the value is missing; the value part then counts as 0. */
  valuePct: number | null;
  reachPct: number;
  /** 0 to 100. */
  score: number;
  valueMissing: boolean;
};

/**
 * Reachability of an average position: 1 at the top of the band, falling
 * linearly to 1/17 at its bottom. `(21 − position) / 17`.
 */
export function reachabilityOf(position: number): number {
  return (
    (OPPORTUNITY_MAX_POSITION + 1 - position) /
    (OPPORTUNITY_MAX_POSITION + 1 - OPPORTUNITY_MIN_POSITION)
  );
}

/**
 * Percentile of `value` within `population`:
 * `(values below + 0.5 × values equal) / n`. Equal values share a percentile
 * and a single value is 0.5. `value` has to be part of the population.
 */
export function percentileOf(
  value: number,
  population: readonly number[],
): number {
  if (population.length === 0) return 0;
  let below = 0;
  let equal = 0;
  for (const other of population) {
    if (other < value) below += 1;
    else if (other === value) equal += 1;
  }
  return (below + 0.5 * equal) / population.length;
}

/**
 * Percentile of every distinct value of `population`, in O(n log n): the
 * population is sorted once and each run of equal values gets
 * `(values below + 0.5 × values equal) / n`. Same result as calling
 * {@link percentileOf} per value, which is O(n) each and made a project with
 * tens of thousands of candidate pages block the worker for half a minute.
 */
export function percentileLookup(
  population: readonly number[],
): Map<number, number> {
  const sorted = Float64Array.from(population).sort();
  const lookup = new Map<number, number>();
  const n = sorted.length;
  let start = 0;
  while (start < n) {
    let end = start + 1;
    while (end < n && sorted[end] === sorted[start]) end += 1;
    lookup.set(sorted[start]!, (start + 0.5 * (end - start)) / n);
    start = end;
  }
  return lookup;
}

/**
 * Which unit the business value is measured in: key events as soon as the
 * project has one anywhere in the window, otherwise the engagement rate, and
 * visits where the source measures no engagement either.
 */
export function chooseValueBasis(
  totalKeyEventsInWindow: number,
  engagementMeasured = true,
): OpportunityValueBasis {
  if (totalKeyEventsInWindow > 0) return "key_events";
  return engagementMeasured ? "engagement_rate" : "visits";
}

/**
 * Landing-page totals of one page in the window, reduced to the raw business
 * value of the chosen basis. `null` when the page has no matched row, when the
 * metric of the basis is not measured, or, for the engagement rate, with fewer
 * than {@link OPPORTUNITY_MIN_SESSIONS_FOR_RATE} sessions.
 */
export function valueRawOf(
  totals: OpportunityLandingTotals | null,
  valueBasis: OpportunityValueBasis,
): number | null {
  if (!totals) return null;
  if (valueBasis === "visits") return totals.sessions;
  if (valueBasis === "key_events") return totals.keyEvents;
  if (totals.sessions < OPPORTUNITY_MIN_SESSIONS_FOR_RATE) return null;
  if (totals.engagedSessions === null) return null;
  return totals.engagedSessions / totals.sessions;
}

/** Why {@link valueRawOf} found no value for a page; null when it did. */
export function valueMissingReasonOf(
  totals: OpportunityLandingTotals | null,
  valueBasis: OpportunityValueBasis,
): OpportunityValueMissingReason | null {
  if (valueRawOf(totals, valueBasis) !== null) return null;
  return totals === null ? "no_landing_page" : "too_few_sessions";
}

/** Shares of the three parts in a score; they sum to 1. */
export type ScoreWeights = Readonly<{
  demand: number;
  value: number;
  reach: number;
}>;

export type PartsScore = {
  demandPct: number;
  /** Null when the value is missing; the value part then counts as 0. */
  valuePct: number | null;
  reachPct: number;
  /** 0 to 100. */
  score: number;
};

/**
 * The score of every item from its three raw values: each part is the
 * percentile among all items, weighted. An item without a value counts 0 for
 * that part and is not part of the population the others are measured against.
 * Result order matches input order. Shared by the page ranking and the query
 * score of striking distance.
 */
export function scoreParts(
  items: readonly { demand: number; value: number | null; reach: number }[],
  weights: ScoreWeights,
): PartsScore[] {
  const demandPercentiles = percentileLookup(items.map((item) => item.demand));
  const reachPercentiles = percentileLookup(items.map((item) => item.reach));
  const valuePercentiles = percentileLookup(
    items
      .map((item) => item.value)
      .filter((value): value is number => value !== null),
  );

  return items.map((item) => {
    const demandPct = demandPercentiles.get(item.demand)!;
    const reachPct = reachPercentiles.get(item.reach)!;
    const valuePct =
      item.value === null ? null : valuePercentiles.get(item.value)!;

    return {
      demandPct,
      valuePct,
      reachPct,
      score: Math.round(
        100 *
          (weights.demand * demandPct +
            weights.value * (valuePct ?? 0) +
            weights.reach * reachPct),
      ),
    };
  });
}

/**
 * Ranks candidate pages. Each part is a percentile among the project's
 * candidate pages; a page without a value stays in the list with a value part
 * of 0 and is not part of the population the others are measured against.
 *
 * Order: score, then demand impressions, then URL, so the result does not
 * depend on the input order.
 */
export function scoreOpportunities(
  candidates: readonly OpportunityCandidate[],
  { valueBasis }: { valueBasis: OpportunityValueBasis },
): ScoredOpportunity[] {
  const raw = candidates.map((candidate) => ({
    demand: candidate.demandImpressions,
    value: valueRawOf(candidate.landing, valueBasis),
    reach: reachabilityOf(candidate.avgPosition),
  }));
  const parts = scoreParts(raw, OPPORTUNITY_WEIGHTS);

  const scored = candidates.map((candidate, index): ScoredOpportunity => {
    const { value: valueRaw, reach: reachRaw } = raw[index]!;

    return {
      ...candidate,
      ...parts[index]!,
      valueRaw,
      valueMissingReason: valueMissingReasonOf(candidate.landing, valueBasis),
      reachRaw,
      valueMissing: valueRaw === null,
    };
  });

  return scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.demandImpressions - a.demandImpressions ||
      (a.pageUrl < b.pageUrl ? -1 : a.pageUrl > b.pageUrl ? 1 : 0),
  );
}
