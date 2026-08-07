import { and, desc, eq, gte, inArray, lt, lte, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  gscDailyQuery,
  gscDailyQueryCountry,
  gscDailyQueryPage,
  keywordGroupRules,
  keywordGroups,
  keywordQueries,
  projectGscProperties,
} from "#server/db/schema.postgres";

export type KeywordGroupRow = typeof keywordGroups.$inferSelect;
export type NewKeywordGroupRow = typeof keywordGroups.$inferInsert;
export type KeywordGroupRuleRow = typeof keywordGroupRules.$inferSelect;
export type NewKeywordGroupRuleRow = typeof keywordGroupRules.$inferInsert;

/**
 * Every `gsc_daily_query`/`gsc_daily_query_country`/`gsc_daily_query_page`
 * method below is bounded by a mandatory SQL date range — these are
 * TimescaleDB hypertables chunked by `date` (see gsc-daily-query.repo.ts).
 * `recentSince`/`previousSince` are accepted as parameters rather than
 * computed here: the original `changeWindowDates()` in
 * server/utils/keyword-groups.ts derives them from `new Date()`, which is a
 * service-layer concern, not a repository one.
 */

// ---- group + rule CRUD --------------------------------------------------

export async function listGroupsByProject(
  projectId: number,
): Promise<KeywordGroupRow[]> {
  return db
    .select()
    .from(keywordGroups)
    .where(eq(keywordGroups.projectId, projectId));
}

export async function findGroupByProjectAndCuid(
  projectId: number,
  cuid: string,
): Promise<KeywordGroupRow | undefined> {
  const rows = await db
    .select()
    .from(keywordGroups)
    .where(
      and(eq(keywordGroups.projectId, projectId), eq(keywordGroups.cuid, cuid)),
    )
    .limit(1);

  return rows[0];
}

/** Rules for a fixed set of groups. Returns `[]` without querying when `groupIds` is empty. */
export async function listRulesByGroupIds(
  groupIds: number[],
): Promise<KeywordGroupRuleRow[]> {
  if (groupIds.length === 0) return [];
  return db
    .select()
    .from(keywordGroupRules)
    .where(inArray(keywordGroupRules.groupId, groupIds));
}

/** Rules for a single group. Consumed by `loadKeywordGroupByCuid`. */
export async function listRulesByGroupId(
  groupId: number,
): Promise<KeywordGroupRuleRow[]> {
  return db
    .select()
    .from(keywordGroupRules)
    .where(eq(keywordGroupRules.groupId, groupId));
}

export async function deleteGroupByIdAndProject(
  id: number,
  projectId: number,
): Promise<void> {
  await db
    .delete(keywordGroups)
    .where(
      and(eq(keywordGroups.id, id), eq(keywordGroups.projectId, projectId)),
    );
}

// ---- transactional group+rule writes ------------------------------------

/**
 * FIXED (spec 6.3 finding 7). The group and its rules used to be written as a
 * loose sequence of independent statements from the service layer, and the
 * update path is the dangerous one: UPDATE name, DELETE every rule, INSERT the
 * new set. A crash, a connection drop or a rollback between the DELETE and the
 * INSERT does not leave a half-created group — it leaves an EXISTING, working
 * group with no rules at all, so it silently matches nothing. That is data
 * loss on a routine edit.
 *
 * Both pairs are one transaction now, and the granular `insertGroup` /
 * `updateGroupName` / `deleteRulesByGroupId` / `insertRulesIgnoringDuplicates`
 * functions are deliberately NOT exported any more: keeping them public is
 * keeping the loose sequence one import away from being reassembled.
 *
 * The `database` parameter (defaulting to the real `db`) is the same
 * transaction-injection seam project-delete.repo.ts uses, and exists so the
 * boundary itself can be asserted without a live Postgres — see
 * server/repositories/__tests__/group-writes-transactional.test.ts.
 */
export type GroupWriteTransaction = Pick<
  typeof db,
  "insert" | "update" | "delete"
>;

export type GroupWriteDatabase = {
  transaction<T>(
    callback: (tx: GroupWriteTransaction) => Promise<T>,
  ): Promise<T>;
};

/** Rule payload without `groupId` — the caller cannot know it before the group row exists. */
export type KeywordGroupRuleValues = Omit<NewKeywordGroupRuleRow, "groupId">;

async function insertRules(
  tx: GroupWriteTransaction,
  groupId: number,
  rules: ReadonlyArray<KeywordGroupRuleValues>,
): Promise<void> {
  if (rules.length === 0) return;
  await tx
    .insert(keywordGroupRules)
    .values(rules.map((rule) => ({ ...rule, groupId })))
    .onConflictDoNothing()
    .execute();
}

/** Inserts the group and its rules atomically. Throws the raw `DrizzleQueryError` on a duplicate `(projectId, name)`; `isUniqueViolation` (#server/services/errors) is what reads it. */
export async function insertGroupWithRules(
  values: NewKeywordGroupRow,
  rules: ReadonlyArray<KeywordGroupRuleValues>,
  database: GroupWriteDatabase = db as GroupWriteDatabase,
): Promise<{ id: number; cuid: string; name: string }> {
  return database.transaction(async (tx) => {
    const rows = await tx
      .insert(keywordGroups)
      .values(values)
      .returning({
        id: keywordGroups.id,
        cuid: keywordGroups.cuid,
        name: keywordGroups.name,
      })
      .execute();
    const group = rows[0]!;

    await insertRules(tx, group.id, rules);

    return group;
  });
}

/** Renames the group and replaces its rule set wholesale, atomically. Same duplicate-name behavior as `insertGroupWithRules`; a clash rolls the rule replacement back with it. */
export async function renameGroupAndReplaceRules(
  id: number,
  name: string,
  updatedAt: Date,
  rules: ReadonlyArray<KeywordGroupRuleValues>,
  database: GroupWriteDatabase = db as GroupWriteDatabase,
): Promise<void> {
  await database.transaction(async (tx) => {
    await tx
      .update(keywordGroups)
      .set({ name, updatedAt })
      .where(eq(keywordGroups.id, id))
      .execute();
    await tx
      .delete(keywordGroupRules)
      .where(eq(keywordGroupRules.groupId, id))
      .execute();
    await insertRules(tx, id, rules);
  });
}

// ---- GSC property / query-candidate lookups -----------------------------

/** GSC property ids attached to the project (used to scope hypertable reads). */
export async function listProjectGscPropertyIds(
  projectId: number,
): Promise<number[]> {
  const rows = await db
    .select({ id: sql<number>`${projectGscProperties.id}` })
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, projectId));
  return rows.map((row) => row.id);
}

export type KeywordQueryCandidateRow = {
  query: string;
  normalizedQuery: string;
  cuid: string;
};

/** Project's deduped queries, already carrying their stored normalized form. */
export async function listQueryCandidatesByProject(
  projectId: number,
): Promise<KeywordQueryCandidateRow[]> {
  return db
    .select({
      query: sql<string>`${keywordQueries.query}`,
      normalizedQuery: sql<string>`${keywordQueries.normalizedQuery}`,
      cuid: sql<string>`${keywordQueries.cuid}`,
    })
    .from(keywordQueries)
    .where(eq(keywordQueries.projectId, projectId));
}

// ---- GSC group-matching aggregations ------------------------------------

export type KeywordGroupQueryMetricRow = {
  query: string;
  clicks: unknown;
  impressions: unknown;
  positionWeightedTotal: unknown;
  positionWeight: unknown;
  recentWeightedTotal: unknown;
  recentWeight: unknown;
  previousWeightedTotal: unknown;
  previousWeight: unknown;
};

/** Per-matched-query totals plus recent/previous change-window weighted-position numerators. Consumed by `fetchKeywordGroupQueryMetrics`. */
export async function queryMetricsByQueries(
  propertyIds: number[],
  country: string,
  startDate: string,
  endDate: string,
  queries: string[],
  recentSince: string,
  previousSince: string,
): Promise<KeywordGroupQueryMetricRow[]> {
  if (queries.length === 0 || propertyIds.length === 0) return [];

  if (country === "all") {
    return (await db
      .select({
        query: sql<string>`${gscDailyQuery.query}`,
        clicks: sql<number>`SUM(${gscDailyQuery.clicks})`,
        impressions: sql<number>`SUM(${gscDailyQuery.impressions})`,
        positionWeightedTotal: sql<number>`SUM(${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END)`,
        positionWeight: sql<number>`SUM(CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END)`,
        recentWeightedTotal: sql<number>`SUM(CASE WHEN ${gscDailyQuery.date} >= ${recentSince} THEN ${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END ELSE 0 END)`,
        recentWeight: sql<number>`SUM(CASE WHEN ${gscDailyQuery.date} >= ${recentSince} THEN CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END ELSE 0 END)`,
        previousWeightedTotal: sql<number>`SUM(CASE WHEN ${gscDailyQuery.date} >= ${previousSince} AND ${gscDailyQuery.date} < ${recentSince} THEN ${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END ELSE 0 END)`,
        previousWeight: sql<number>`SUM(CASE WHEN ${gscDailyQuery.date} >= ${previousSince} AND ${gscDailyQuery.date} < ${recentSince} THEN CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END ELSE 0 END)`,
      })
      .from(gscDailyQuery)
      .where(
        and(
          inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
          gte(gscDailyQuery.date, startDate),
          lte(gscDailyQuery.date, endDate),
          inArray(gscDailyQuery.query, queries),
        ),
      )
      .groupBy(sql`${gscDailyQuery.query}`)
      .execute()) as KeywordGroupQueryMetricRow[];
  }

  return (await db
    .select({
      query: sql<string>`${gscDailyQueryCountry.query}`,
      clicks: sql<number>`SUM(${gscDailyQueryCountry.clicks})`,
      impressions: sql<number>`SUM(${gscDailyQueryCountry.impressions})`,
      positionWeightedTotal: sql<number>`SUM(${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END)`,
      positionWeight: sql<number>`SUM(CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END)`,
      recentWeightedTotal: sql<number>`SUM(CASE WHEN ${gscDailyQueryCountry.date} >= ${recentSince} THEN ${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END ELSE 0 END)`,
      recentWeight: sql<number>`SUM(CASE WHEN ${gscDailyQueryCountry.date} >= ${recentSince} THEN CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END ELSE 0 END)`,
      previousWeightedTotal: sql<number>`SUM(CASE WHEN ${gscDailyQueryCountry.date} >= ${previousSince} AND ${gscDailyQueryCountry.date} < ${recentSince} THEN ${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END ELSE 0 END)`,
      previousWeight: sql<number>`SUM(CASE WHEN ${gscDailyQueryCountry.date} >= ${previousSince} AND ${gscDailyQueryCountry.date} < ${recentSince} THEN CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END ELSE 0 END)`,
    })
    .from(gscDailyQueryCountry)
    .where(
      and(
        inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryCountry.date, startDate),
        lte(gscDailyQueryCountry.date, endDate),
        eq(gscDailyQueryCountry.country, country),
        inArray(gscDailyQueryCountry.query, queries),
      ),
    )
    .groupBy(sql`${gscDailyQueryCountry.query}`)
    .execute()) as KeywordGroupQueryMetricRow[];
}

export type DailyQueryTrendRow = {
  date: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
};

/** Daily group trend over the matched query set (summed per date). Consumed by `fetchKeywordGroupTrendRows`. */
export async function trendRowsByQueries(
  propertyIds: number[],
  country: string,
  queries: string[],
  startDate: string,
  endDate: string,
): Promise<DailyQueryTrendRow[]> {
  if (queries.length === 0 || propertyIds.length === 0) return [];

  if (country === "all") {
    return (await db
      .select({
        date: sql<string>`${gscDailyQuery.date}`,
        clicks: sql<number>`SUM(${gscDailyQuery.clicks})`,
        impressions: sql<number>`SUM(${gscDailyQuery.impressions})`,
        position: sql<number>`SUM(${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END) * 1.0 / NULLIF(SUM(CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END), 0)`,
      })
      .from(gscDailyQuery)
      .where(
        and(
          inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
          gte(gscDailyQuery.date, startDate),
          lte(gscDailyQuery.date, endDate),
          inArray(gscDailyQuery.query, queries),
        ),
      )
      .groupBy(sql`${gscDailyQuery.date}`)
      .execute()) as DailyQueryTrendRow[];
  }

  return (await db
    .select({
      date: sql<string>`${gscDailyQueryCountry.date}`,
      clicks: sql<number>`SUM(${gscDailyQueryCountry.clicks})`,
      impressions: sql<number>`SUM(${gscDailyQueryCountry.impressions})`,
      position: sql<number>`SUM(${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END) * 1.0 / NULLIF(SUM(CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END), 0)`,
    })
    .from(gscDailyQueryCountry)
    .where(
      and(
        inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryCountry.date, startDate),
        lte(gscDailyQueryCountry.date, endDate),
        eq(gscDailyQueryCountry.country, country),
        inArray(gscDailyQueryCountry.query, queries),
      ),
    )
    .groupBy(sql`${gscDailyQueryCountry.date}`)
    .execute()) as DailyQueryTrendRow[];
}

export type QueryPageAggRow = {
  pageId: number | null;
  pageUrl: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
};

/** Ranking pages for the matched query set, summed per page URL. Consumed by `fetchKeywordGroupPageRows`. Country-independent: `gsc_daily_query_page` has no country dimension. */
export async function pageRowsByQueries(
  propertyIds: number[],
  queries: string[],
  startDate: string,
  endDate: string,
): Promise<QueryPageAggRow[]> {
  if (queries.length === 0 || propertyIds.length === 0) return [];

  return (await db
    .select({
      pageId: sql<number | null>`MAX(${gscDailyQueryPage.pageId})`,
      pageUrl: sql<string>`${gscDailyQueryPage.pageUrl}`,
      clicks: sql<number>`SUM(${gscDailyQueryPage.clicks})`,
      impressions: sql<number>`SUM(${gscDailyQueryPage.impressions})`,
      position: sql<number>`SUM(${gscDailyQueryPage.position} * CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END) * 1.0 / NULLIF(SUM(CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END), 0)`,
    })
    .from(gscDailyQueryPage)
    .where(
      and(
        inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryPage.date, startDate),
        lte(gscDailyQueryPage.date, endDate),
        inArray(gscDailyQueryPage.query, queries),
      ),
    )
    .groupBy(sql`${gscDailyQueryPage.pageUrl}`)
    .execute()) as QueryPageAggRow[];
}

export type HistoricalQueryPageRow = QueryPageAggRow & { date: string };

/**
 * Pages that ranked for the matched query set before the current window
 * (per page/day). Consumed by `fetchKeywordGroupHistoricalPageRows`, whose
 * caller computes `startDate` via `subtractDaysIso(beforeDate,
 * HISTORICAL_PAGE_LOOKBACK_DAYS)` — this repository only enforces the
 * `[startDate, beforeDate)` bound.
 */
export async function historicalPageRowsByQueries(
  propertyIds: number[],
  startDate: string,
  beforeDate: string,
  queries: string[],
): Promise<HistoricalQueryPageRow[]> {
  if (queries.length === 0 || propertyIds.length === 0) return [];

  return (await db
    .select({
      date: sql<string>`${gscDailyQueryPage.date}`,
      pageId: sql<number | null>`MAX(${gscDailyQueryPage.pageId})`,
      pageUrl: sql<string>`${gscDailyQueryPage.pageUrl}`,
      clicks: sql<number>`SUM(${gscDailyQueryPage.clicks})`,
      impressions: sql<number>`SUM(${gscDailyQueryPage.impressions})`,
      position: sql<number>`SUM(${gscDailyQueryPage.position} * CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END) * 1.0 / NULLIF(SUM(CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END), 0)`,
    })
    .from(gscDailyQueryPage)
    .where(
      and(
        inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryPage.date, startDate),
        lt(gscDailyQueryPage.date, beforeDate),
        inArray(gscDailyQueryPage.query, queries),
      ),
    )
    .groupBy(sql`${gscDailyQueryPage.pageUrl}`, sql`${gscDailyQueryPage.date}`)
    .execute()) as HistoricalQueryPageRow[];
}

export type QuerySuggestionInputRow = {
  query: string;
  clicks: unknown;
  impressions: unknown;
};

/** Per-query clicks/impressions for the project's top queries by clicks, capped at `limit`. Consumed by `fetchProjectQuerySuggestionInputs`. */
export async function querySuggestionInputRows(
  propertyIds: number[],
  country: string,
  startDate: string,
  endDate: string,
  limit: number,
): Promise<QuerySuggestionInputRow[]> {
  if (propertyIds.length === 0) return [];

  if (country === "all") {
    return (await db
      .select({
        query: sql<string>`${gscDailyQuery.query}`,
        clicks: sql<number>`SUM(${gscDailyQuery.clicks})`,
        impressions: sql<number>`SUM(${gscDailyQuery.impressions})`,
      })
      .from(gscDailyQuery)
      .where(
        and(
          inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
          gte(gscDailyQuery.date, startDate),
          lte(gscDailyQuery.date, endDate),
        ),
      )
      .groupBy(sql`${gscDailyQuery.query}`)
      .orderBy(desc(sql`SUM(${gscDailyQuery.clicks})`))
      .limit(limit)
      .execute()) as QuerySuggestionInputRow[];
  }

  return (await db
    .select({
      query: sql<string>`${gscDailyQueryCountry.query}`,
      clicks: sql<number>`SUM(${gscDailyQueryCountry.clicks})`,
      impressions: sql<number>`SUM(${gscDailyQueryCountry.impressions})`,
    })
    .from(gscDailyQueryCountry)
    .where(
      and(
        inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryCountry.date, startDate),
        lte(gscDailyQueryCountry.date, endDate),
        eq(gscDailyQueryCountry.country, country),
      ),
    )
    .groupBy(sql`${gscDailyQueryCountry.query}`)
    .orderBy(desc(sql`SUM(${gscDailyQueryCountry.clicks})`))
    .limit(limit)
    .execute()) as QuerySuggestionInputRow[];
}

/** Distinct `(query, pageUrl)` pairs for the matched set in the window. Consumed by `fetchKeywordGroupQueryPagePairs` (server/utils/keyword-group-list-metrics.ts). */
export async function queryPagePairsByQueries(
  propertyIds: number[],
  queries: string[],
  startDate: string,
  endDate: string,
): Promise<{ query: string; pageUrl: string }[]> {
  if (queries.length === 0 || propertyIds.length === 0) return [];

  return (await db
    .select({
      query: sql<string>`${gscDailyQueryPage.query}`,
      pageUrl: sql<string>`${gscDailyQueryPage.pageUrl}`,
    })
    .from(gscDailyQueryPage)
    .where(
      and(
        inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryPage.date, startDate),
        lte(gscDailyQueryPage.date, endDate),
        inArray(gscDailyQueryPage.query, queries),
      ),
    )
    .groupBy(sql`${gscDailyQueryPage.query}`, sql`${gscDailyQueryPage.pageUrl}`)
    .execute()) as { query: string; pageUrl: string }[];
}

/** Subset of `queries` with any impressions in the window (period-active). Consumed by `fetchActiveQueries` (server/utils/keyword-group-list-metrics.ts). */
export async function activeQueryRowsByQueries(
  propertyIds: number[],
  country: string,
  queries: string[],
  startDate: string,
  endDate: string,
): Promise<{ query: string }[]> {
  if (queries.length === 0 || propertyIds.length === 0) return [];

  if (country === "all") {
    return (await db
      .select({ query: sql<string>`${gscDailyQuery.query}` })
      .from(gscDailyQuery)
      .where(
        and(
          inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
          gte(gscDailyQuery.date, startDate),
          lte(gscDailyQuery.date, endDate),
          inArray(gscDailyQuery.query, queries),
        ),
      )
      .groupBy(sql`${gscDailyQuery.query}`)
      .having(sql`SUM(${gscDailyQuery.impressions}) > 0`)
      .execute()) as { query: string }[];
  }

  return (await db
    .select({ query: sql<string>`${gscDailyQueryCountry.query}` })
    .from(gscDailyQueryCountry)
    .where(
      and(
        inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryCountry.date, startDate),
        lte(gscDailyQueryCountry.date, endDate),
        eq(gscDailyQueryCountry.country, country),
        inArray(gscDailyQueryCountry.query, queries),
      ),
    )
    .groupBy(sql`${gscDailyQueryCountry.query}`)
    .having(sql`SUM(${gscDailyQueryCountry.impressions}) > 0`)
    .execute()) as { query: string }[];
}
