import { and, desc, eq, gte, inArray, lte, sql, type SQL } from "drizzle-orm";

import { db } from "#server/db";
import { serpOwnPositions, serpRankings } from "#server/db/schema.postgres";
import { visibleTo } from "#server/repositories/serp-day-withheld.repo";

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
 * The stored position of a ranking row, as the LEFT JOIN of a read returns it:
 * `own` is null when there is no own-position row for the day (not computed
 * yet), which is not the same as a row with a null rank.
 */
export type WithOwn<Row> = Row & { own: OwnPositionValue | null };

const ownColumns = {
  ownDate: serpOwnPositions.date,
  ownRank: serpOwnPositions.rank,
  ownUrl: serpOwnPositions.url,
  ownTitle: serpOwnPositions.title,
  ownDuplicateUrls: serpOwnPositions.duplicateUrls,
};

type OwnColumns = {
  ownDate: string | null;
  ownRank: number | null;
  ownUrl: string | null;
  ownTitle: string | null;
  ownDuplicateUrls: string[] | null;
};

function splitOwn<Row extends OwnColumns>(
  row: Row,
): WithOwn<Omit<Row, keyof OwnColumns>> {
  const { ownDate, ownRank, ownUrl, ownTitle, ownDuplicateUrls, ...rest } = row;
  return {
    ...rest,
    own:
      ownDate === null
        ? null
        : {
            rank: ownRank,
            url: ownUrl,
            title: ownTitle,
            duplicateUrls: ownDuplicateUrls ?? [],
          },
  };
}

/** The join condition: same unit and day, the given domain, bounded for chunk exclusion. */
function joinOwn(domain: string, from: string, to?: string): SQL {
  return and(
    eq(serpOwnPositions.serpKeywordId, serpRankings.serpKeywordId),
    eq(serpOwnPositions.date, serpRankings.date),
    eq(serpOwnPositions.domain, domain),
    gte(serpOwnPositions.date, from),
    to ? lte(serpOwnPositions.date, to) : undefined,
  )!;
}

export type RankingSummaryRow = {
  serpKeywordId: number;
  date: string;
  features: string[];
  fetchedAt: Date;
};

/**
 * Measured days on/after `sinceDate` of a fixed set of units, newest first,
 * with the stored own position of `domain` and without the `items` payload.
 * Backs the tracked-keyword listing and the alert run.
 */
export async function listSummariesSince(
  serpKeywordIds: number[],
  domain: string,
  sinceDate: string,
  visibleToProject?: number,
): Promise<WithOwn<RankingSummaryRow>[]> {
  if (serpKeywordIds.length === 0) return [];
  const rows = await db
    .select({
      serpKeywordId: serpRankings.serpKeywordId,
      date: serpRankings.date,
      features: serpRankings.features,
      fetchedAt: serpRankings.fetchedAt,
      ...ownColumns,
    })
    .from(serpRankings)
    .leftJoin(serpOwnPositions, joinOwn(domain, sinceDate))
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
    .orderBy(desc(serpRankings.date));
  return rows.map(splitOwn);
}

export type RangeRow = { serpKeywordId: number; date: string };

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
  const rows = await db
    .select({
      serpKeywordId: serpRankings.serpKeywordId,
      date: serpRankings.date,
      ...ownColumns,
    })
    .from(serpRankings)
    .leftJoin(serpOwnPositions, joinOwn(domain, startDate, endDate))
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
    .orderBy(serpRankings.date);
  return rows.map(splitOwn);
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
  const rows = await db
    .select({
      serpKeywordId: serpRankings.serpKeywordId,
      date: serpRankings.date,
      features: serpRankings.features,
      ...ownColumns,
    })
    .from(serpRankings)
    .leftJoin(serpOwnPositions, joinOwn(domain, startDate, endDate))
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
    .orderBy(serpRankings.date);
  return rows.map(splitOwn);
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
  rows: WithOwn<{ serpKeywordId: number; date: string; features: string[] }>[];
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

  const rows = await db
    .select({
      serpKeywordId: serpRankings.serpKeywordId,
      date: serpRankings.date,
      features: serpRankings.features,
      ...ownColumns,
    })
    .from(serpRankings)
    .leftJoin(serpOwnPositions, joinOwn(domain, latest.date, latest.date))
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
    );
  return { measuredOn: latest.date, rows: rows.map(splitOwn) };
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
