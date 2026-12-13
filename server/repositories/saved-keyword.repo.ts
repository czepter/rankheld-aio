import {
  and,
  asc,
  count,
  eq,
  gte,
  inArray,
  lte,
  sql,
  type AnyColumn,
  type SQL,
} from "drizzle-orm";

import { db } from "#server/db";
import {
  keywordTags,
  projectKeywordMetrics,
  savedKeywords,
  savedKeywordTags,
} from "#server/db/schema.postgres";
import { sqlList } from "#server/repositories/sql-list";
import type {
  SavedKeywordFilter,
  SavedKeywordSortKey,
} from "~~/shared/types/saved-keywords";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";

export type SavedKeywordRow = typeof savedKeywords.$inferSelect;
export type SavedKeywordInsert = typeof savedKeywords.$inferInsert;

const BATCH = 1000;

export type MarketKey = {
  normalizedKeyword: string;
  locationCode: number;
  languageCode: string;
};

export function marketKeyString(key: MarketKey): string {
  return `${key.locationCode}|${key.languageCode}|${key.normalizedKeyword}`;
}

/** Postgres advisory-lock class of the per-project saved keyword lock. */
const SAVED_LOCK_CLASS = 5001;

/**
 * Serialises writers of one project's saved list until the transaction ends, so
 * two requests cannot both pass the limit check. Call inside a transaction.
 */
export async function lockProject(projectId: number): Promise<void> {
  await db.execute(
    sql`SELECT pg_advisory_xact_lock(${SAVED_LOCK_CLASS}, ${projectId})`,
  );
}

export async function countByProject(projectId: number): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(savedKeywords)
    .where(eq(savedKeywords.projectId, projectId));
  return row?.n ?? 0;
}

/** The keys, out of `keys`, that the project has saved already. */
export async function findExisting(
  projectId: number,
  keys: MarketKey[],
): Promise<Map<string, SavedKeywordRow>> {
  const found = new Map<string, SavedKeywordRow>();
  const markets = new Map<string, MarketKey[]>();
  for (const key of keys) {
    const market = `${key.locationCode}|${key.languageCode}`;
    const list = markets.get(market) ?? [];
    list.push(key);
    markets.set(market, list);
  }
  for (const list of markets.values()) {
    const { locationCode, languageCode } = list[0]!;
    for (let i = 0; i < list.length; i += BATCH) {
      const rows = await db
        .select()
        .from(savedKeywords)
        .where(
          and(
            eq(savedKeywords.projectId, projectId),
            eq(savedKeywords.locationCode, locationCode),
            eq(savedKeywords.languageCode, languageCode),
            inArray(
              savedKeywords.normalizedKeyword,
              list.slice(i, i + BATCH).map((key) => key.normalizedKeyword),
            ),
          ),
        );
      for (const row of rows) found.set(marketKeyString(row), row);
    }
  }
  return found;
}

export type UpsertedKeyword = MarketKey & { id: number; inserted: boolean };

/**
 * Inserts the rows, or touches `updated_at` of the ones that exist. Set-based:
 * one statement per 1,000 rows. The rows must be distinct on the unique key
 * (the caller dedupes), or Postgres refuses to touch a row twice.
 */
export async function upsertMany(
  rows: SavedKeywordInsert[],
): Promise<UpsertedKeyword[]> {
  const result: UpsertedKeyword[] = [];
  for (let i = 0; i < rows.length; i += BATCH) {
    const written = await db
      .insert(savedKeywords)
      .values(rows.slice(i, i + BATCH))
      .onConflictDoUpdate({
        target: [
          savedKeywords.projectId,
          savedKeywords.normalizedKeyword,
          savedKeywords.locationCode,
          savedKeywords.languageCode,
        ],
        set: { updatedAt: sql`now()` },
      })
      .returning({
        id: savedKeywords.id,
        normalizedKeyword: savedKeywords.normalizedKeyword,
        locationCode: savedKeywords.locationCode,
        languageCode: savedKeywords.languageCode,
        // `xmax` is 0 for a row this statement inserted.
        inserted: sql<boolean>`(xmax = 0)`,
      });
    result.push(...written);
  }
  return result;
}

/** The ids, out of `ids`, that belong to the project. Others match nothing. */
export async function idsInProject(
  projectId: number,
  ids: number[],
): Promise<number[]> {
  const found: number[] = [];
  for (let i = 0; i < ids.length; i += BATCH * 5) {
    const rows = await db
      .select({ id: savedKeywords.id })
      .from(savedKeywords)
      .where(
        and(
          eq(savedKeywords.projectId, projectId),
          inArray(savedKeywords.id, ids.slice(i, i + BATCH * 5)),
        ),
      );
    found.push(...rows.map((row) => row.id));
  }
  return found;
}

/** Deletes the project's rows among `ids`; returns what was deleted. */
export async function deleteByIds(
  projectId: number,
  ids: number[],
): Promise<(MarketKey & { id: number })[]> {
  if (ids.length === 0) return [];
  return db
    .delete(savedKeywords)
    .where(and(eq(savedKeywords.projectId, projectId), inArray(savedKeywords.id, ids)))
    .returning({
      id: savedKeywords.id,
      normalizedKeyword: savedKeywords.normalizedKeyword,
      locationCode: savedKeywords.locationCode,
      languageCode: savedKeywords.languageCode,
    });
}

// ---------------------------------------------------------------------------
// Tags of saved keywords
// ---------------------------------------------------------------------------

export type SavedKeywordTagLink = {
  savedKeywordId: number;
  tagId: number;
  name: string;
  color: number;
};

export async function listTagLinks(
  savedKeywordIds: number[],
): Promise<SavedKeywordTagLink[]> {
  const links: SavedKeywordTagLink[] = [];
  for (let i = 0; i < savedKeywordIds.length; i += BATCH * 5) {
    links.push(
      ...(await db
        .select({
          savedKeywordId: savedKeywordTags.savedKeywordId,
          tagId: savedKeywordTags.tagId,
          name: keywordTags.name,
          color: keywordTags.color,
        })
        .from(savedKeywordTags)
        .innerJoin(keywordTags, eq(keywordTags.id, savedKeywordTags.tagId))
        .where(
          inArray(
            savedKeywordTags.savedKeywordId,
            savedKeywordIds.slice(i, i + BATCH * 5),
          ),
        )
        .orderBy(asc(keywordTags.normalizedName))),
    );
  }
  return links;
}

/** Links every keyword to every tag. Existing links stay. Set-based. */
export async function addTagLinks(
  savedKeywordIds: number[],
  tagIds: number[],
): Promise<number> {
  if (savedKeywordIds.length === 0 || tagIds.length === 0) return 0;
  let added = 0;
  const perStatement = Math.max(1, Math.floor(5000 / tagIds.length));
  for (let i = 0; i < savedKeywordIds.length; i += perStatement) {
    const pairs = savedKeywordIds
      .slice(i, i + perStatement)
      .flatMap((savedKeywordId) =>
        tagIds.map((tagId) => ({ savedKeywordId, tagId })),
      );
    const rows = await db
      .insert(savedKeywordTags)
      .values(pairs)
      .onConflictDoNothing()
      .returning({ id: savedKeywordTags.savedKeywordId });
    added += rows.length;
  }
  return added;
}

export async function removeTagLinks(
  savedKeywordIds: number[],
  tagIds: number[],
): Promise<number> {
  if (savedKeywordIds.length === 0 || tagIds.length === 0) return 0;
  let removed = 0;
  for (let i = 0; i < savedKeywordIds.length; i += BATCH * 5) {
    const rows = await db
      .delete(savedKeywordTags)
      .where(
        and(
          inArray(savedKeywordTags.savedKeywordId, savedKeywordIds.slice(i, i + BATCH * 5)),
          inArray(savedKeywordTags.tagId, tagIds),
        ),
      )
      .returning({ id: savedKeywordTags.savedKeywordId });
    removed += rows.length;
  }
  return removed;
}

/**
 * Keywords among `savedKeywordIds` that would carry more than `max` tags after
 * `adding` new tag links: their tags that are not among `adding`, plus
 * `adding.length`. One query.
 */
export async function keywordsOverTagCap(
  savedKeywordIds: number[],
  adding: number[],
  max: number,
): Promise<number[]> {
  if (savedKeywordIds.length === 0 || adding.length === 0) return [];
  const over: number[] = [];
  for (let i = 0; i < savedKeywordIds.length; i += BATCH * 5) {
    const ids = savedKeywordIds.slice(i, i + BATCH * 5);
    const rows = await db
      .select({ id: savedKeywordTags.savedKeywordId, n: count() })
      .from(savedKeywordTags)
      .where(
        and(
          inArray(savedKeywordTags.savedKeywordId, ids),
          sql`${savedKeywordTags.tagId} NOT IN (${sqlList(adding)})`,
        ),
      )
      .groupBy(savedKeywordTags.savedKeywordId);
    const existing = new Map(rows.map((row) => [row.id, row.n]));
    for (const id of ids) {
      if ((existing.get(id) ?? 0) + adding.length > max) over.push(id);
    }
  }
  return over;
}

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

/**
 * "The project tracks this keyword in this market (any device)". RANKH-47 adds
 * `archived_at` to trackings and archives with `active = false`: that is the
 * place that predicate joins (`AND tk.archived_at IS NULL`), together with
 * `tracked-keyword.repo.ts#listTrackedInMarket`.
 */
function trackedExists(): SQL<boolean> {
  return sql<boolean>`EXISTS (
    SELECT 1 FROM tracked_keywords tk
    JOIN serp_keywords sk ON sk.id = tk.serp_keyword_id
    WHERE tk.project_id = ${savedKeywords.projectId}
      AND sk.normalized_keyword = ${savedKeywords.normalizedKeyword}
      AND sk.location_code = ${savedKeywords.locationCode}
      AND sk.language_code = ${savedKeywords.languageCode}
  )`;
}

function withoutTags(): SQL {
  return sql`NOT EXISTS (
    SELECT 1 FROM saved_keyword_tags skt
    WHERE skt.saved_keyword_id = ${savedKeywords.id}
  )`;
}

export async function countUntagged(projectId: number): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(savedKeywords)
    .where(and(eq(savedKeywords.projectId, projectId), withoutTags()));
  return row?.n ?? 0;
}

/** The location codes the project's list holds, ascending. */
export async function listLocationCodes(projectId: number): Promise<number[]> {
  const rows = await db
    .selectDistinct({ code: savedKeywords.locationCode })
    .from(savedKeywords)
    .where(eq(savedKeywords.projectId, projectId))
    .orderBy(asc(savedKeywords.locationCode));
  return rows.map((row) => row.code);
}

function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (char) => `\\${char}`);
}

function termsOf(terms: string[] | undefined): string[] {
  return (terms ?? [])
    .map((term) => normalizeSerpKeyword(term))
    .filter((term) => term !== "");
}

function conditions(projectId: number, filter: SavedKeywordFilter): SQL[] {
  const where: SQL[] = [eq(savedKeywords.projectId, projectId)];
  const q = filter.q ? normalizeSerpKeyword(filter.q) : "";
  if (q !== "") {
    where.push(
      sql`${savedKeywords.normalizedKeyword} LIKE ${`%${escapeLike(q)}%`}`,
    );
  }
  for (const term of termsOf(filter.include)) {
    where.push(
      sql`${savedKeywords.normalizedKeyword} LIKE ${`%${escapeLike(term)}%`}`,
    );
  }
  for (const term of termsOf(filter.exclude)) {
    where.push(
      sql`${savedKeywords.normalizedKeyword} NOT LIKE ${`%${escapeLike(term)}%`}`,
    );
  }
  // A range filter leaves out rows without a value: NULL never satisfies it.
  const ranges: [AnyColumn, number | undefined, number | undefined][] = [
    [projectKeywordMetrics.volume, filter.volumeMin, filter.volumeMax],
    [projectKeywordMetrics.cpc, filter.cpcMin, filter.cpcMax],
    [projectKeywordMetrics.difficulty, filter.difficultyMin, filter.difficultyMax],
  ];
  for (const [column, min, max] of ranges) {
    if (min !== undefined) where.push(gte(column, min));
    if (max !== undefined) where.push(lte(column, max));
  }
  if (filter.tag && filter.tag.length > 0) {
    where.push(sql`EXISTS (
      SELECT 1 FROM saved_keyword_tags skt
      WHERE skt.saved_keyword_id = ${savedKeywords.id}
        AND skt.tag_id IN (${sqlList(filter.tag)})
    )`);
  }
  if (filter.location && filter.location.length > 0) {
    where.push(inArray(savedKeywords.locationCode, filter.location));
  }
  if (filter.untagged) where.push(withoutTags());
  return where;
}

function metricsJoin() {
  return and(
    eq(projectKeywordMetrics.projectId, savedKeywords.projectId),
    eq(projectKeywordMetrics.normalizedKeyword, savedKeywords.normalizedKeyword),
    eq(projectKeywordMetrics.locationCode, savedKeywords.locationCode),
    eq(projectKeywordMetrics.languageCode, savedKeywords.languageCode),
  );
}

/** Rows without a value for the sorted metric come last in both directions. */
function orderBy(sort: SavedKeywordSortKey, dir: "asc" | "desc"): SQL[] {
  const direction = dir === "asc" ? sql`ASC` : sql`DESC`;
  const metric = (column: AnyColumn) =>
    sql`${column} ${direction} NULLS LAST`;
  const tie = sql`${savedKeywords.id} DESC`;
  switch (sort) {
    case "keyword":
      return [sql`${savedKeywords.normalizedKeyword} ${direction}`, tie];
    case "volume":
      return [metric(projectKeywordMetrics.volume), tie];
    case "cpc":
      return [metric(projectKeywordMetrics.cpc), tie];
    case "competition":
      return [metric(projectKeywordMetrics.competition), tie];
    case "difficulty":
      return [metric(projectKeywordMetrics.difficulty), tie];
    case "updated":
      return [sql`${savedKeywords.updatedAt} ${direction}`, tie];
    case "created":
    default:
      return [sql`${savedKeywords.createdAt} ${direction}`, sql`${savedKeywords.id} ${direction}`];
  }
}

export type SavedKeywordListRow = {
  id: number;
  keyword: string;
  normalizedKeyword: string;
  locationCode: number;
  languageCode: string;
  source: string;
  createdAt: Date;
  updatedAt: Date;
  volume: number | null;
  cpc: number | null;
  competition: number | null;
  difficulty: number | null;
  intent: string | null;
  nationalLocationCode: number | null;
  metricsFetchedAt: Date | null;
  isTracked: boolean;
};

/** One page (or, with `limit` null, every row) of the filtered list. */
export async function list(
  projectId: number,
  filter: SavedKeywordFilter,
  order: { sort: SavedKeywordSortKey; dir: "asc" | "desc" },
  page: { limit: number | null; offset: number },
): Promise<SavedKeywordListRow[]> {
  const query = db
    .select({
      id: savedKeywords.id,
      keyword: savedKeywords.keyword,
      normalizedKeyword: savedKeywords.normalizedKeyword,
      locationCode: savedKeywords.locationCode,
      languageCode: savedKeywords.languageCode,
      source: savedKeywords.source,
      createdAt: savedKeywords.createdAt,
      updatedAt: savedKeywords.updatedAt,
      volume: projectKeywordMetrics.volume,
      cpc: projectKeywordMetrics.cpc,
      competition: projectKeywordMetrics.competition,
      difficulty: projectKeywordMetrics.difficulty,
      intent: projectKeywordMetrics.intent,
      nationalLocationCode: projectKeywordMetrics.nationalLocationCode,
      metricsFetchedAt: projectKeywordMetrics.fetchedAt,
      isTracked: trackedExists(),
    })
    .from(savedKeywords)
    .leftJoin(projectKeywordMetrics, metricsJoin())
    .where(and(...conditions(projectId, filter)))
    .orderBy(...orderBy(order.sort, order.dir))
    .offset(page.offset);
  return page.limit === null ? query : query.limit(page.limit);
}

export async function countFiltered(
  projectId: number,
  filter: SavedKeywordFilter,
): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(savedKeywords)
    .leftJoin(projectKeywordMetrics, metricsJoin())
    .where(and(...conditions(projectId, filter)));
  return row?.n ?? 0;
}

// ---------------------------------------------------------------------------
// What a metric refresh reads
// ---------------------------------------------------------------------------

/**
 * The distinct (keyword, market) pairs of saved keywords: the project's whole
 * list, or the given ids (ids of another project match nothing).
 */
export async function listMarketKeys(
  projectId: number,
  ids: number[] | null,
): Promise<MarketKey[]> {
  const base = [eq(savedKeywords.projectId, projectId)];
  const select = {
    normalizedKeyword: savedKeywords.normalizedKeyword,
    locationCode: savedKeywords.locationCode,
    languageCode: savedKeywords.languageCode,
  };
  if (ids === null) {
    return db
      .select(select)
      .from(savedKeywords)
      .where(and(...base));
  }
  const keys: MarketKey[] = [];
  for (let i = 0; i < ids.length; i += BATCH * 5) {
    keys.push(
      ...(await db
        .select(select)
        .from(savedKeywords)
        .where(and(...base, inArray(savedKeywords.id, ids.slice(i, i + BATCH * 5))))),
    );
  }
  return keys;
}


/**
 * Removes the kept metrics of keywords that left the saved list, unless a
 * tracking of the project still uses the keyword in that market (the tracked
 * list reads its difficulty from the same row). One statement per 1,000 keys.
 *
 * RANKH-47 archives trackings with `archived_at`; an archived tracking no
 * longer needs its row, so `AND tk.archived_at IS NULL` joins the subquery
 * when that column exists (as in `trackedExists` above).
 */
export async function deleteMetricsNotUsedByTrackings(
  projectId: number,
  keys: MarketKey[],
): Promise<number> {
  let removed = 0;
  for (let i = 0; i < keys.length; i += BATCH) {
    const pairs = sql.join(
      keys
        .slice(i, i + BATCH)
        .map(
          (key) =>
            sql`(${key.normalizedKeyword}, ${key.locationCode}::int, ${key.languageCode})`,
        ),
      sql`, `,
    );
    const rows = await db.execute(sql`
      DELETE FROM project_keyword_metrics m
      WHERE m.project_id = ${projectId}
        AND (m.normalized_keyword, m.location_code, m.language_code) IN (${pairs})
        AND NOT EXISTS (
          SELECT 1 FROM tracked_keywords tk
          JOIN serp_keywords sk ON sk.id = tk.serp_keyword_id
          WHERE tk.project_id = m.project_id
            AND sk.normalized_keyword = m.normalized_keyword
            AND sk.location_code = m.location_code
            AND sk.language_code = m.language_code
        )
      RETURNING 1
    `);
    removed += rows.length;
  }
  return removed;
}

/** The normalised keywords, out of `normalizedKeywords`, the project has saved in this market. */
export async function listSavedInMarket(
  projectId: number,
  locationCode: number,
  languageCode: string,
  normalizedKeywords: string[],
): Promise<Set<string>> {
  const saved = new Set<string>();
  for (let i = 0; i < normalizedKeywords.length; i += BATCH) {
    const rows = await db
      .select({ normalizedKeyword: savedKeywords.normalizedKeyword })
      .from(savedKeywords)
      .where(
        and(
          eq(savedKeywords.projectId, projectId),
          eq(savedKeywords.locationCode, locationCode),
          eq(savedKeywords.languageCode, languageCode),
          inArray(
            savedKeywords.normalizedKeyword,
            normalizedKeywords.slice(i, i + BATCH),
          ),
        ),
      );
    for (const row of rows) saved.add(row.normalizedKeyword);
  }
  return saved;
}
