/**
 * Pure maths of the Search Performance blocks below the KPI strips (changes,
 * clicks by position, chances, brand split) for Bing and for both sources.
 *
 * Every formula is the Google one:
 * - a position is the mean weighted by `GREATEST(impressions, 1)`
 * - changes: clicks difference per item between the two windows, an item in
 *   one window only counts 0 on the other side (`new` / `dropped`), the
 *   biggest gains and losses win, ties go to the larger impressions
 *   difference, then to the text
 * - buckets: position up to 3, 10, 20, 50, beyond; queries without
 *   impressions do not count
 * - chances: queries at position 10 or better whose CTR is below the mean CTR
 *   of their bucket, most impressions first
 *
 * Bing and Google stats of one key are added before any of that runs, so a key
 * that both sources know counts once. Nothing in here touches the database.
 */

import type {
  QueryOpportunityRow,
  QueryPositionBucket,
} from "#server/repositories/query-insights.repo";
import type { GscChangeSqlRow } from "#server/repositories/gsc-changes-sql";
import type { KeyStat } from "#server/services/performance/search-performance-combine";
import type { BrandSplitSegment } from "~~/shared/types/gsc-brand";

/** Sums of one key in one window; the position is kept as weighted parts. */
export type WindowStat = {
  clicks: number;
  impressions: number;
  /** Sum of position times weight. */
  positionTotal: number;
  /** Sum of the weights, `max(impressions, 1)` per row. */
  positionWeight: number;
};

export const EMPTY_STAT: WindowStat = {
  clicks: 0,
  impressions: 0,
  positionTotal: 0,
  positionWeight: 0,
};

export function addStats(a: WindowStat, b: WindowStat): WindowStat {
  return {
    clicks: a.clicks + b.clicks,
    impressions: a.impressions + b.impressions,
    positionTotal: a.positionTotal + b.positionTotal,
    positionWeight: a.positionWeight + b.positionWeight,
  };
}

export function statPosition(stat: WindowStat): number | null {
  return stat.positionWeight > 0
    ? stat.positionTotal / stat.positionWeight
    : null;
}

/** A stat from figures whose position already is the weighted mean. */
export function statOf(figures: {
  clicks: number;
  impressions: number;
  position: number | null;
}): WindowStat {
  const weight = Math.max(figures.impressions, 1);
  const hasPosition = figures.position !== null && figures.position > 0;
  return {
    clicks: figures.clicks,
    impressions: figures.impressions,
    positionTotal: hasPosition ? figures.position! * weight : 0,
    positionWeight: hasPosition ? weight : 0,
  };
}

export const statOfBing = (stat: KeyStat): WindowStat =>
  statOf({
    clicks: stat.clicks,
    impressions: stat.impressions,
    position: stat.impressionPosition,
  });

export type StatMap = Map<string, WindowStat>;

/** Adds `stat` to the entry of `key`. */
export function addTo(map: StatMap, key: string, stat: WindowStat): void {
  map.set(key, addStats(map.get(key) ?? EMPTY_STAT, stat));
}

/* ----------------------------------------------------------------- changes */

export type ChangeIdentity = { item: string; pageId: number | null };

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * `biggestChanges` of the SQL over two maps of stats: the `limit` items that
 * gained and the `limit` that lost the most clicks.
 */
export function rankChanges(
  now: ReadonlyMap<string, WindowStat>,
  before: ReadonlyMap<string, WindowStat>,
  identities: ReadonlyMap<string, ChangeIdentity>,
  limit: number,
): GscChangeSqlRow[] {
  const keys = new Set<string>([...now.keys(), ...before.keys()]);
  const rows = [...keys].map((key) => {
    const current = now.get(key);
    const previous = before.get(key);
    const identity = identities.get(key);
    const row: GscChangeSqlRow = {
      bucket: "gained",
      item: identity?.item ?? key,
      pageId: identity?.pageId ?? null,
      clicksNow: current?.clicks ?? 0,
      clicksBefore: previous?.clicks ?? 0,
      impressionsNow: current?.impressions ?? 0,
      impressionsBefore: previous?.impressions ?? 0,
      positionNow: current ? statPosition(current) : null,
      positionBefore: previous ? statPosition(previous) : null,
      state: !previous ? "new" : !current ? "dropped" : "existing",
    };
    return row;
  });
  const clicksDiff = (row: GscChangeSqlRow) => row.clicksNow - row.clicksBefore;
  const impressionsDiff = (row: GscChangeSqlRow) =>
    row.impressionsNow - row.impressionsBefore;

  const gained = rows
    .filter((row) => clicksDiff(row) > 0)
    .sort(
      (a, b) =>
        clicksDiff(b) - clicksDiff(a) ||
        impressionsDiff(b) - impressionsDiff(a) ||
        compareText(a.item, b.item),
    )
    .slice(0, limit)
    .map((row) => ({ ...row, bucket: "gained" as const }));
  const lost = rows
    .filter((row) => clicksDiff(row) < 0)
    .sort(
      (a, b) =>
        clicksDiff(a) - clicksDiff(b) ||
        impressionsDiff(a) - impressionsDiff(b) ||
        compareText(a.item, b.item),
    )
    .slice(0, limit)
    .map((row) => ({ ...row, bucket: "lost" as const }));
  return [...gained, ...lost];
}

/* ------------------------------------------------------------ query totals */

export type QueryTotal = {
  query: string;
  clicks: number;
  impressions: number;
  position: number;
};

/** The query totals of one window, keyed by normalized query. */
export type QueryTotalMap = Map<string, { query: string; stat: WindowStat }>;

export const BUCKET_ORDER: QueryPositionBucket[] = [
  "top3",
  "top4to10",
  "top11to20",
  "top21to50",
  "top51plus",
];

export function bucketOf(position: number): QueryPositionBucket {
  if (position <= 3) return "top3";
  if (position <= 10) return "top4to10";
  if (position <= 20) return "top11to20";
  if (position <= 50) return "top21to50";
  return "top51plus";
}

export type BucketTotals = Record<
  QueryPositionBucket,
  { queries: number; clicks: number; impressions: number }
>;

export function emptyBuckets(): BucketTotals {
  return {
    top3: { queries: 0, clicks: 0, impressions: 0 },
    top4to10: { queries: 0, clicks: 0, impressions: 0 },
    top11to20: { queries: 0, clicks: 0, impressions: 0 },
    top21to50: { queries: 0, clicks: 0, impressions: 0 },
    top51plus: { queries: 0, clicks: 0, impressions: 0 },
  };
}

function shiftBucket(
  buckets: BucketTotals,
  position: number,
  sign: 1 | -1,
  total: { clicks: number; impressions: number },
): void {
  const bucket = buckets[bucketOf(position)];
  bucket.queries += sign;
  bucket.clicks += sign * total.clicks;
  bucket.impressions += sign * total.impressions;
}

/** A query counts when it has impressions and with them a position. */
const qualifies = (stat: WindowStat) =>
  stat.impressions > 0 && statPosition(stat) !== null;

/**
 * The buckets of Google's queries with the keys of the other source put in.
 * `google` holds the buckets over all of Google's queries, `googleRows` the
 * stored rows of the keys `other` has (one per spelling). A key both know
 * leaves its Google bucket and enters the bucket of its combined position.
 */
export function mergeBuckets(
  google: BucketTotals,
  googleRows: ReadonlyMap<string, readonly QueryTotal[]>,
  other: ReadonlyMap<string, WindowStat>,
): BucketTotals {
  const result = emptyBuckets();
  for (const bucket of BUCKET_ORDER) result[bucket] = { ...google[bucket] };
  for (const [key, otherStat] of other) {
    if (!qualifies(otherStat)) continue;
    let combined = otherStat;
    for (const row of googleRows.get(key) ?? []) {
      shiftBucket(result, row.position, -1, row);
      combined = addStats(
        combined,
        statOf({
          clicks: row.clicks,
          impressions: row.impressions,
          position: row.position,
        }),
      );
    }
    shiftBucket(result, statPosition(combined)!, 1, combined);
  }
  return result;
}

export type ChanceInput = {
  query: string;
  stat: WindowStat;
};

type ScoredChance = {
  query: string;
  clicks: number;
  impressions: number;
  position: number;
  ctr: number;
  bucket: QueryPositionBucket;
};

export type ChanceBucketSum = { bucket: string; total: number; count: number };

function scoreChances(queries: readonly ChanceInput[]): ScoredChance[] {
  return queries.flatMap(({ query, stat }) => {
    const position = statPosition(stat);
    if (stat.impressions <= 0 || position === null || position > 10) return [];
    return [
      {
        query,
        clicks: stat.clicks,
        impressions: stat.impressions,
        position,
        ctr: stat.clicks / stat.impressions,
        bucket: bucketOf(position),
      },
    ];
  });
}

/** The sum and the count of the CTRs per position bucket. */
export function ctrSums(queries: readonly ChanceInput[]): ChanceBucketSum[] {
  const sums = new Map<string, ChanceBucketSum>();
  for (const row of scoreChances(queries)) {
    const sum = sums.get(row.bucket) ?? {
      bucket: row.bucket,
      total: 0,
      count: 0,
    };
    sum.total += row.ctr;
    sum.count += 1;
    sums.set(row.bucket, sum);
  }
  return [...sums.values()];
}

function belowMean(
  scored: readonly ScoredChance[],
  means: ReadonlyMap<string, number>,
  limit: number,
): QueryOpportunityRow[] {
  return scored
    .flatMap((row) => {
      const bucketCtr = means.get(row.bucket);
      return bucketCtr === undefined ? [] : [{ ...row, bucketCtr }];
    })
    .filter((row) => row.ctr < row.bucketCtr)
    .sort(
      (a, b) => b.impressions - a.impressions || compareText(a.query, b.query),
    )
    .slice(0, limit)
    .map(({ bucket: _bucket, ...row }) => row);
}

/**
 * The chances: queries at position 10 or better with a CTR below the mean CTR
 * of their bucket (position up to 3, 4 to 10), most impressions first.
 */
export function chanceRows(
  queries: readonly ChanceInput[],
  limit: number,
): QueryOpportunityRow[] {
  const means = new Map(
    ctrSums(queries).map((sum) => [sum.bucket, sum.total / sum.count]),
  );
  return belowMean(scoreChances(queries), means, limit);
}

/** The chances against means that were worked out over a larger set. */
export function chanceRowsAgainst(
  queries: readonly ChanceInput[],
  means: ReadonlyMap<string, number>,
  limit: number,
): QueryOpportunityRow[] {
  return belowMean(scoreChances(queries), means, limit);
}

/** Mean CTR per bucket over `queries` and the `outside` sums together. */
export function meansOf(
  queries: readonly ChanceInput[],
  outside: readonly ChanceBucketSum[],
): Map<string, number> {
  const sums = new Map<string, { total: number; count: number }>();
  for (const sum of [...ctrSums(queries), ...outside]) {
    const known = sums.get(sum.bucket) ?? { total: 0, count: 0 };
    known.total += sum.total;
    known.count += sum.count;
    sums.set(sum.bucket, known);
  }
  return new Map(
    [...sums].map(([bucket, sum]) => [bucket, sum.total / sum.count]),
  );
}

/* -------------------------------------------------------------- brand split */

export type SegmentSums = {
  clicks: number;
  impressions: number;
  positionTotal: number;
  positionWeight: number;
};

export const emptySegmentSums = (): SegmentSums => ({
  clicks: 0,
  impressions: 0,
  positionTotal: 0,
  positionWeight: 0,
});

/** One Bing row of a week into the sums of its segment. */
export function addBingWeekRow(
  sums: SegmentSums,
  row: { clicks: number; impressions: number; position: number | null },
): void {
  sums.clicks += row.clicks;
  sums.impressions += row.impressions;
  if (row.position !== null && row.position > 0 && row.impressions > 0) {
    sums.positionTotal += row.position * row.impressions;
    sums.positionWeight += row.impressions;
  }
}

/** The rollup of Google already carries `position * impressions` as a weight. */
export function addGoogleDay(
  sums: SegmentSums,
  row: { clicks: number; impressions: number; positionWeight: number },
): void {
  sums.clicks += row.clicks;
  sums.impressions += row.impressions;
  sums.positionTotal += row.positionWeight;
  sums.positionWeight += row.impressions;
}

export function toSegment(sums: SegmentSums): BrandSplitSegment {
  return {
    clicks: sums.clicks,
    impressions: sums.impressions,
    position:
      sums.positionWeight > 0 ? sums.positionTotal / sums.positionWeight : null,
  };
}
