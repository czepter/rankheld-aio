import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";

import { db } from "#server/db";
import { serpOwnPositions, serpRankings } from "#server/db/schema.postgres";
import { viewerSerpDepth } from "#server/repositories/account-quota.repo";
import { visibleTo } from "#server/repositories/serp-day-withheld.repo";
import { rankWithinDepth } from "~~/shared/utils/serp-depth";

/** `db` or a `db.transaction(...)` handle — anything queryable. */
type Executor = Omit<typeof db, "$client">;

/**
 * What the stored own position of one unit and day says. Exactly the values
 * `ownItemForDomain` and `ownDuplicateUrls` give for that day's items
 * (server/services/serp/own-position.ts computes them).
 */
export type OwnPositionValue = {
  /** Best organic rank of the domain; null when it is not in the list. */
  rank: number | null;
  url: string | null;
  title: string | null;
  /** Every own URL on the SERP when there is more than one, else empty. */
  duplicateUrls: string[];
};

export type NewOwnPosition = OwnPositionValue & {
  serpKeywordId: number;
  /** Comparable form (`comparableDomain`). */
  domain: string;
  date: string;
};

/** Rows per INSERT; keeps the statement far below the parameter limit. */
const WRITE_CHUNK = 500;

/**
 * Writes the own positions, replacing a row that already holds the same
 * (unit, domain, day): the value is a pure function of that day's items, so
 * the newest computation wins. Chunked; pass a transaction `executor` to make
 * it part of the transaction that stores the ranking.
 */
export async function upsertMany(
  rows: readonly NewOwnPosition[],
  executor: Executor = db,
): Promise<void> {
  for (let start = 0; start < rows.length; start += WRITE_CHUNK) {
    await executor
      .insert(serpOwnPositions)
      .values(rows.slice(start, start + WRITE_CHUNK).map((row) => ({ ...row })))
      .onConflictDoUpdate({
        target: [
          serpOwnPositions.serpKeywordId,
          serpOwnPositions.domain,
          serpOwnPositions.date,
        ],
        set: {
          rank: sql`excluded.rank`,
          url: sql`excluded.url`,
          title: sql`excluded.title`,
          duplicateUrls: sql`excluded.duplicate_urls`,
          computedAt: sql`now()`,
        },
      });
  }
}

export type UnitDomain = { serpKeywordId: number; domain: string };

export type RankingToCompute = {
  serpKeywordId: number;
  domain: string;
  date: string;
  items: unknown;
};

/**
 * Stored rankings of the given (unit, domain) pairs that have no own-position
 * row yet, ordered by unit, domain and date. A day computed as "not ranking"
 * has a row (null rank), so it is not listed again. `sinceDate` bounds the
 * read for the nightly run. Returns `[]` without querying for no pairs.
 */
export async function listRankingsMissingOwnPosition(
  pairs: readonly UnitDomain[],
  limit: number,
  sinceDate?: string,
): Promise<RankingToCompute[]> {
  if (pairs.length === 0) return [];
  const values = sql.join(
    pairs.map(
      (pair) => sql`(${pair.serpKeywordId}::int, ${pair.domain}::text)`,
    ),
    sql`, `,
  );
  const rows = await db.execute<{
    serp_keyword_id: number;
    domain: string;
    date: string;
    items: unknown;
  }>(sql`
    SELECT r.serp_keyword_id, p.domain, r.date::text AS date, r.items
    FROM (VALUES ${values}) AS p(serp_keyword_id, domain)
    JOIN serp_rankings r ON r.serp_keyword_id = p.serp_keyword_id
    WHERE ${sinceDate ? sql`r.date >= ${sinceDate}::date` : sql`true`}
      AND NOT EXISTS (
        SELECT 1 FROM serp_own_positions o
        WHERE o.serp_keyword_id = r.serp_keyword_id
          AND o.domain = p.domain
          AND o.date = r.date
          ${sinceDate ? sql`AND o.date >= ${sinceDate}::date` : sql``}
      )
    ORDER BY r.serp_keyword_id, p.domain, r.date
    LIMIT ${limit}
  `);
  return rows.map((row) => ({
    serpKeywordId: Number(row.serp_keyword_id),
    domain: row.domain,
    date: row.date,
    items: row.items,
  }));
}

/**
 * The stored position of a ranking row, as the reads attach it: `own` is null
 * when there is no own-position row for the day (not computed yet), which is
 * not the same as a row with a null rank.
 */
export type WithOwn<Row> = Row & { own: OwnPositionValue | null };

type OwnByUnitDay = Map<string, OwnPositionValue>;

const ownKey = (serpKeywordId: number, date: string) =>
  `${serpKeywordId}|${date}`;

/**
 * The own positions of `domain` for the given units in `[from, to]` (open-ended
 * without `to`), keyed by unit and day. The reads attach them in memory
 * instead of LEFT JOINing `serp_own_positions`: that
 * table is a compressed hypertable, and the planner joined it with a merge
 * join over an input that was not sorted ("mergejoin input data is out of
 * order"). A single-table query cannot take that plan.
 *
 * For a project, cut to its depth (RANKH-106): a position below it reads as not
 * ranking.
 */
async function loadOwn(
  serpKeywordIds: number[],
  domain: string,
  from: string,
  to: string | undefined,
  visibleToProject: number | undefined,
): Promise<OwnByUnitDay> {
  const rows = await db
    .select({
      serpKeywordId: serpOwnPositions.serpKeywordId,
      date: serpOwnPositions.date,
      rank: serpOwnPositions.rank,
      url: serpOwnPositions.url,
      title: serpOwnPositions.title,
      duplicateUrls: serpOwnPositions.duplicateUrls,
    })
    .from(serpOwnPositions)
    .where(
      and(
        inArray(serpOwnPositions.serpKeywordId, serpKeywordIds),
        eq(serpOwnPositions.domain, domain),
        gte(serpOwnPositions.date, from),
        to ? lte(serpOwnPositions.date, to) : undefined,
      ),
    );
  const byUnitDay: OwnByUnitDay = new Map();
  for (const row of rows) {
    byUnitDay.set(ownKey(row.serpKeywordId, row.date), {
      rank: row.rank,
      url: row.url,
      title: row.title,
      duplicateUrls: row.duplicateUrls ?? [],
    });
  }
  if (visibleToProject !== undefined && rows.length > 0) {
    await cutOwn(byUnitDay, rows, await viewerSerpDepth(visibleToProject));
  }
  return byUnitDay;
}

/** Cuts stored own positions, in place, to what `depth` positions show. */
async function cutOwn(
  byUnitDay: OwnByUnitDay,
  rows: readonly { serpKeywordId: number; date: string }[],
  depth: number,
): Promise<void> {
  const withDuplicates: { serpKeywordId: number; date: string }[] = [];
  for (const row of rows) {
    const key = ownKey(row.serpKeywordId, row.date);
    const own = byUnitDay.get(key)!;
    if (own.rank === null) continue;
    if (rankWithinDepth(own.rank, depth) === null) {
      byUnitDay.set(key, {
        rank: null,
        url: null,
        title: null,
        duplicateUrls: [],
      });
    } else if (own.duplicateUrls.length > 0) {
      withDuplicates.push(row);
    }
  }
  if (withDuplicates.length === 0) return;

  // The stored URLs carry no rank. Only for days stored deeper than `depth`,
  // the items say which of them are still within it.
  const values = sql.join(
    withDuplicates.map(
      (row) => sql`(${row.serpKeywordId}::int, ${row.date}::date)`,
    ),
    sql`, `,
  );
  const deeper = await db.execute<{
    serp_keyword_id: number;
    date: string;
    urls: string[] | null;
  }>(sql`
    SELECT r.serp_keyword_id, r.date::text AS date,
      array_agg(e->>'url') FILTER (WHERE (e->>'rank')::int <= ${depth}) AS urls
    FROM serp_rankings r, jsonb_array_elements(r.items) e
    WHERE (r.serp_keyword_id, r.date) IN (${values})
    GROUP BY r.serp_keyword_id, r.date
    HAVING max((e->>'rank')::int) > ${depth}
  `);
  for (const day of deeper) {
    const key = ownKey(Number(day.serp_keyword_id), day.date);
    const own = byUnitDay.get(key)!;
    const within = new Set(day.urls ?? []);
    const urls = own.duplicateUrls.filter((url) => within.has(url));
    byUnitDay.set(key, {
      ...own,
      duplicateUrls: urls.length > 1 ? urls : [],
    });
  }
}

function attachOwn<Row extends { serpKeywordId: number; date: string }>(
  row: Row,
  own: OwnByUnitDay,
): WithOwn<Row> {
  return { ...row, own: own.get(ownKey(row.serpKeywordId, row.date)) ?? null };
}

export type RankingSummaryRow = {
  serpKeywordId: number;
  date: string;
  features: string[];
  fetchedAt: Date;
  /** Organic results stored for the day; says how far the list reached. */
  resultCount: number;
  /** Total results reported for the query; says whether there are more. */
  seResultsCount: number | null;
};

/**
 * Measured days on/after `sinceDate` of a fixed set of units, newest first,
 * with the stored own position of `domain` (read separately, merged in memory) and
 * without the `items` payload.
 * Backs the tracked-keyword listing and the alert run.
 */
export async function listSummariesSince(
  serpKeywordIds: number[],
  domain: string,
  sinceDate: string,
  visibleToProject?: number,
): Promise<WithOwn<RankingSummaryRow>[]> {
  if (serpKeywordIds.length === 0) return [];
  const [rows, own] = await Promise.all([
    db
      .select({
        serpKeywordId: serpRankings.serpKeywordId,
        date: serpRankings.date,
        features: serpRankings.features,
        fetchedAt: serpRankings.fetchedAt,
        resultCount: serpRankings.resultCount,
        seResultsCount: serpRankings.seResultsCount,
      })
      .from(serpRankings)
      .where(
        and(
          visibleTo(
            visibleToProject,
            serpRankings.serpKeywordId,
            serpRankings.date,
          ),
          inArray(serpRankings.serpKeywordId, serpKeywordIds),
          gte(serpRankings.date, sinceDate),
        ),
      )
      .orderBy(desc(serpRankings.date)),
    loadOwn(serpKeywordIds, domain, sinceDate, undefined, visibleToProject),
  ]);
  return rows.map((row) => attachOwn(row, own));
}

export type RangeRow = {
  serpKeywordId: number;
  date: string;
  resultCount: number;
  seResultsCount: number | null;
};

/**
 * Measured days in `[startDate, endDate]` of a fixed set of units, oldest
 * first, with the stored own position of `domain`. Backs the trend, the window
 * summary, the weekly summary and the position series of one keyword.
 */
export async function listRange(
  serpKeywordIds: number[],
  domain: string,
  startDate: string,
  endDate: string,
  visibleToProject?: number,
): Promise<WithOwn<RangeRow>[]> {
  if (serpKeywordIds.length === 0) return [];
  const [rows, own] = await Promise.all([
    db
      .select({
        serpKeywordId: serpRankings.serpKeywordId,
        date: serpRankings.date,
        resultCount: serpRankings.resultCount,
        seResultsCount: serpRankings.seResultsCount,
      })
      .from(serpRankings)
      .where(
        and(
          visibleTo(
            visibleToProject,
            serpRankings.serpKeywordId,
            serpRankings.date,
          ),
          inArray(serpRankings.serpKeywordId, serpKeywordIds),
          gte(serpRankings.date, startDate),
          lte(serpRankings.date, endDate),
        ),
      )
      .orderBy(serpRankings.date),
    loadOwn(serpKeywordIds, domain, startDate, endDate, visibleToProject),
  ]);
  return rows.map((row) => attachOwn(row, own));
}

/** `listRange` plus the feature flags, for the units carried onto the latest day. */
export async function listRangeWithFeatures(
  serpKeywordIds: number[],
  domain: string,
  startDate: string,
  endDate: string,
  visibleToProject?: number,
): Promise<WithOwn<RangeRow & { features: string[] }>[]> {
  if (serpKeywordIds.length === 0) return [];
  const [rows, own] = await Promise.all([
    db
      .select({
        serpKeywordId: serpRankings.serpKeywordId,
        date: serpRankings.date,
        features: serpRankings.features,
        resultCount: serpRankings.resultCount,
        seResultsCount: serpRankings.seResultsCount,
      })
      .from(serpRankings)
      .where(
        and(
          visibleTo(
            visibleToProject,
            serpRankings.serpKeywordId,
            serpRankings.date,
          ),
          inArray(serpRankings.serpKeywordId, serpKeywordIds),
          gte(serpRankings.date, startDate),
          lte(serpRankings.date, endDate),
        ),
      )
      .orderBy(serpRankings.date),
    loadOwn(serpKeywordIds, domain, startDate, endDate, visibleToProject),
  ]);
  return rows.map((row) => attachOwn(row, own));
}

export type RangeWithFeatureItemsRow = RangeRow & {
  features: string[];
  featureItems: unknown;
};

/**
 * `listRangeWithFeatures` plus `featureItems` — without organic `items` or
 * `aiOverviewSections`. Consumed by `getTrackedKeywordDetail`, which needs
 * block entries for `summarizeCompareSites` and `summarizeAiOverview` while
 * reading the own organic rank from `serp_own_positions`.
 */
export async function listRangeWithFeatureItems(
  serpKeywordIds: number[],
  domain: string,
  startDate: string,
  endDate: string,
  visibleToProject?: number,
): Promise<WithOwn<RangeWithFeatureItemsRow>[]> {
  if (serpKeywordIds.length === 0) return [];
  const [rows, own] = await Promise.all([
    db
      .select({
        serpKeywordId: serpRankings.serpKeywordId,
        date: serpRankings.date,
        features: serpRankings.features,
        featureItems: serpRankings.featureItems,
        resultCount: serpRankings.resultCount,
        seResultsCount: serpRankings.seResultsCount,
      })
      .from(serpRankings)
      .where(
        and(
          visibleTo(
            visibleToProject,
            serpRankings.serpKeywordId,
            serpRankings.date,
          ),
          inArray(serpRankings.serpKeywordId, serpKeywordIds),
          gte(serpRankings.date, startDate),
          lte(serpRankings.date, endDate),
        ),
      )
      .orderBy(serpRankings.date),
    loadOwn(serpKeywordIds, domain, startDate, endDate, visibleToProject),
  ]);
  return rows.map((row) => attachOwn(row, own));
}

export type LatestWithFeatureItemsRow = RankingSummaryRow & {
  featureItems: unknown;
};

/**
 * Most recent visible measured day for one technical unit with its stored own
 * position of `domain`, feature flags, and `featureItems` — without loading
 * organic `items` or `aiOverviewSections`. Consumed by
 * `getTrackedKeywordDetail`.
 */
export async function findLatestWithFeatureItems(
  serpKeywordId: number,
  domain: string,
  visibleToProject?: number,
): Promise<WithOwn<LatestWithFeatureItemsRow> | undefined> {
  const [row] = await db
    .select({
      serpKeywordId: serpRankings.serpKeywordId,
      date: serpRankings.date,
      features: serpRankings.features,
      featureItems: serpRankings.featureItems,
      fetchedAt: serpRankings.fetchedAt,
      resultCount: serpRankings.resultCount,
      seResultsCount: serpRankings.seResultsCount,
    })
    .from(serpRankings)
    .where(
      and(
        eq(serpRankings.serpKeywordId, serpKeywordId),
        visibleTo(
          visibleToProject,
          serpRankings.serpKeywordId,
          serpRankings.date,
        ),
      ),
    )
    .orderBy(desc(serpRankings.date))
    .limit(1);
  if (!row) return undefined;
  const own = await loadOwn(
    [serpKeywordId],
    domain,
    row.date,
    row.date,
    visibleToProject,
  );
  return attachOwn(row, own);
}

/**
 * Everything measured on the newest day that has any measurement inside
 * `[startDate, endDate]`, with the stored own position of `domain` and without
 * `items`. Same two bounded queries as `serpRankingRepo.listLatestDayBySerpKeywordIds`.
 */
export async function listLatestDay(
  serpKeywordIds: number[],
  domain: string,
  startDate: string,
  endDate: string,
  visibleToProject?: number,
): Promise<{
  measuredOn: string | null;
  rows: WithOwn<RangeRow & { features: string[] }>[];
}> {
  if (serpKeywordIds.length === 0) return { measuredOn: null, rows: [] };

  const [latest] = await db
    .select({ date: serpRankings.date })
    .from(serpRankings)
    .where(
      and(
        visibleTo(
          visibleToProject,
          serpRankings.serpKeywordId,
          serpRankings.date,
        ),
        inArray(serpRankings.serpKeywordId, serpKeywordIds),
        gte(serpRankings.date, startDate),
        lte(serpRankings.date, endDate),
      ),
    )
    .orderBy(desc(serpRankings.date))
    .limit(1);
  if (!latest?.date) return { measuredOn: null, rows: [] };

  const [rows, own] = await Promise.all([
    db
      .select({
        serpKeywordId: serpRankings.serpKeywordId,
        date: serpRankings.date,
        features: serpRankings.features,
        resultCount: serpRankings.resultCount,
        seResultsCount: serpRankings.seResultsCount,
      })
      .from(serpRankings)
      .where(
        and(
          visibleTo(
            visibleToProject,
            serpRankings.serpKeywordId,
            serpRankings.date,
          ),
          inArray(serpRankings.serpKeywordId, serpKeywordIds),
          eq(serpRankings.date, latest.date),
        ),
      ),
    loadOwn(serpKeywordIds, domain, latest.date, latest.date, visibleToProject),
  ]);
  return {
    measuredOn: latest.date,
    rows: rows.map((row) => attachOwn(row, own)),
  };
}

/**
 * The oldest day any of the units has a stored ranking visible to the project,
 * or null when none has. Ordered and limited rather than `MIN()`, so the
 * planner walks the (unit, date) index instead of scanning every chunk.
 */
export async function firstRankingDate(
  serpKeywordIds: number[],
  visibleToProject?: number,
): Promise<string | null> {
  if (serpKeywordIds.length === 0) return null;
  const [row] = await db
    .select({ date: serpRankings.date })
    .from(serpRankings)
    .where(
      and(
        visibleTo(
          visibleToProject,
          serpRankings.serpKeywordId,
          serpRankings.date,
        ),
        inArray(serpRankings.serpKeywordId, serpKeywordIds),
      ),
    )
    .orderBy(asc(serpRankings.date))
    .limit(1);
  return row?.date ?? null;
}

/** The newest day any of the units has a stored ranking visible to the project. */
export async function latestRankingDate(
  serpKeywordIds: number[],
  visibleToProject?: number,
): Promise<string | null> {
  if (serpKeywordIds.length === 0) return null;
  const [row] = await db
    .select({ date: serpRankings.date })
    .from(serpRankings)
    .where(
      and(
        visibleTo(
          visibleToProject,
          serpRankings.serpKeywordId,
          serpRankings.date,
        ),
        inArray(serpRankings.serpKeywordId, serpKeywordIds),
      ),
    )
    .orderBy(desc(serpRankings.date))
    .limit(1);
  return row?.date ?? null;
}

/**
 * When the newest stored ranking of any of the units visible to the project was
 * fetched, however long ago; null when there is none. Ordered and limited as
 * `latestRankingDate`.
 */
export async function latestFetchedAt(
  serpKeywordIds: number[],
  visibleToProject?: number,
): Promise<Date | null> {
  if (serpKeywordIds.length === 0) return null;
  const [row] = await db
    .select({ fetchedAt: serpRankings.fetchedAt })
    .from(serpRankings)
    .where(
      and(
        visibleTo(
          visibleToProject,
          serpRankings.serpKeywordId,
          serpRankings.date,
        ),
        inArray(serpRankings.serpKeywordId, serpKeywordIds),
      ),
    )
    .orderBy(desc(serpRankings.date), desc(serpRankings.fetchedAt))
    .limit(1);
  return row?.fetchedAt ?? null;
}

/**
 * How many of the units have a stored ranking on `date`, as the project sees
 * it. Units that land later the same day change it while the newest date stays
 * the same. One index range on `(unit, date)`.
 */
export async function countRankingsOn(
  serpKeywordIds: number[],
  date: string,
  visibleToProject?: number,
): Promise<number> {
  if (serpKeywordIds.length === 0) return 0;
  const [row] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(serpRankings)
    .where(
      and(
        visibleTo(
          visibleToProject,
          serpRankings.serpKeywordId,
          serpRankings.date,
        ),
        inArray(serpRankings.serpKeywordId, serpKeywordIds),
        eq(serpRankings.date, date),
      ),
    );
  return Number(row?.total ?? 0);
}

/** `listRankingsMissingOwnPosition` as a count, for a dry run. */
export async function countRankingsMissingOwnPosition(
  pairs: readonly UnitDomain[],
  sinceDate?: string,
): Promise<number> {
  if (pairs.length === 0) return 0;
  const values = sql.join(
    pairs.map(
      (pair) => sql`(${pair.serpKeywordId}::int, ${pair.domain}::text)`,
    ),
    sql`, `,
  );
  const rows = await db.execute<{ missing: string }>(sql`
    SELECT count(*) AS missing
    FROM (VALUES ${values}) AS p(serp_keyword_id, domain)
    JOIN serp_rankings r ON r.serp_keyword_id = p.serp_keyword_id
    WHERE ${sinceDate ? sql`r.date >= ${sinceDate}::date` : sql`true`}
      AND NOT EXISTS (
        SELECT 1 FROM serp_own_positions o
        WHERE o.serp_keyword_id = r.serp_keyword_id
          AND o.domain = p.domain
          AND o.date = r.date
          ${sinceDate ? sql`AND o.date >= ${sinceDate}::date` : sql``}
      )
  `);
  return Number(rows[0]?.missing ?? 0);
}
