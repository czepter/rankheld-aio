import { and, eq, gte, inArray, lte, or, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  gscDailyPage,
  gscDailyPageCountry,
  pageGroupRules,
  pageGroups,
  projectGscProperties,
} from "#server/db/schema.postgres";

export type PageGroupRow = typeof pageGroups.$inferSelect;
export type NewPageGroupRow = typeof pageGroups.$inferInsert;
export type PageGroupRuleRow = typeof pageGroupRules.$inferSelect;
export type NewPageGroupRuleRow = typeof pageGroupRules.$inferInsert;

// ---- group + rule CRUD --------------------------------------------------

export async function listGroupsByProject(
  projectId: number,
): Promise<PageGroupRow[]> {
  return db
    .select()
    .from(pageGroups)
    .where(eq(pageGroups.projectId, projectId));
}

export async function findGroupByProjectAndCuid(
  projectId: number,
  cuid: string,
): Promise<PageGroupRow | undefined> {
  const rows = await db
    .select()
    .from(pageGroups)
    .where(and(eq(pageGroups.projectId, projectId), eq(pageGroups.cuid, cuid)))
    .limit(1);

  return rows[0];
}

/** Rules for a fixed set of groups. Returns `[]` without querying when `groupIds` is empty. */
export async function listRulesByGroupIds(
  groupIds: number[],
): Promise<PageGroupRuleRow[]> {
  if (groupIds.length === 0) return [];
  return db
    .select()
    .from(pageGroupRules)
    .where(inArray(pageGroupRules.groupId, groupIds));
}

/** Rules for a single group. Consumed by `loadPageGroupByCuid`. */
export async function listRulesByGroupId(
  groupId: number,
): Promise<PageGroupRuleRow[]> {
  return db
    .select()
    .from(pageGroupRules)
    .where(eq(pageGroupRules.groupId, groupId));
}

export async function deleteGroupByIdAndProject(
  id: number,
  projectId: number,
): Promise<void> {
  await db
    .delete(pageGroups)
    .where(and(eq(pageGroups.id, id), eq(pageGroups.projectId, projectId)));
}

// ---- transactional group+rule writes ------------------------------------

/**
 * FIXED (spec 6.3 finding 7) — same finding and same shape as
 * server/repositories/keyword-group.repo.ts, whose docstring carries the full
 * reasoning. Short version: the update path is UPDATE name, DELETE every rule,
 * INSERT the new set, and a failure between the DELETE and the INSERT strips
 * an existing, working group of its rules. Both pairs are one transaction now,
 * and the granular statements are no longer exported.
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
export type PageGroupRuleValues = Omit<NewPageGroupRuleRow, "groupId">;

async function insertRules(
  tx: GroupWriteTransaction,
  groupId: number,
  rules: ReadonlyArray<PageGroupRuleValues>,
): Promise<void> {
  if (rules.length === 0) return;
  await tx
    .insert(pageGroupRules)
    .values(rules.map((rule) => ({ ...rule, groupId })))
    .onConflictDoNothing()
    .execute();
}

/** Inserts the group and its rules atomically. Throws the raw `DrizzleQueryError` on a duplicate `(projectId, name)`; `isUniqueViolation` (#server/services/errors) is what reads it. */
export async function insertGroupWithRules(
  values: NewPageGroupRow,
  rules: ReadonlyArray<PageGroupRuleValues>,
  database: GroupWriteDatabase = db as GroupWriteDatabase,
): Promise<{ id: number; cuid: string }> {
  return database.transaction(async (tx) => {
    const rows = await tx
      .insert(pageGroups)
      .values(values)
      .returning({ id: pageGroups.id, cuid: pageGroups.cuid })
      .execute();
    const group = rows[0]!;

    await insertRules(tx, group.id, rules);

    return group;
  });
}

/** Renames the group and replaces its rule set wholesale, atomically. A duplicate-name clash rolls the rule replacement back with it. */
export async function renameGroupAndReplaceRules(
  id: number,
  name: string,
  updatedAt: Date,
  rules: ReadonlyArray<PageGroupRuleValues>,
  database: GroupWriteDatabase = db as GroupWriteDatabase,
): Promise<void> {
  await database.transaction(async (tx) => {
    await tx
      .update(pageGroups)
      .set({ name, updatedAt })
      .where(eq(pageGroups.id, id))
      .execute();
    await tx
      .delete(pageGroupRules)
      .where(eq(pageGroupRules.groupId, id))
      .execute();
    await insertRules(tx, id, rules);
  });
}

// ---- GSC group-matching aggregations ------------------------------------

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

export type CanonicalPageMetricRow = {
  pageId: number | null;
  pageUrl: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
  recentWeightedPositionTotal: unknown;
  recentWeightTotal: unknown;
  previousWeightedPositionTotal: unknown;
  previousWeightTotal: unknown;
};

/**
 * Per-page totals (clicks, impressions, weighted position, plus recent/
 * previous change-window weighted-position numerators), from `gsc_daily_page`
 * (`country === "all"`) or `gsc_daily_page_country`, ordered by clicks
 * descending. Consumed by `fetchCanonicalPageGroupMetricRows`.
 * `recentSince`/`previousSince` are accepted as parameters — the original
 * `calculateTrendWindows()` in server/utils/page-groups.ts derives them from
 * `new Date()`, a service-layer concern.
 */
export async function canonicalPageMetricRows(
  propertyIds: number[],
  country: string,
  startDate: string,
  endDate: string,
  recentSince: string,
  previousSince: string,
): Promise<CanonicalPageMetricRow[]> {
  if (propertyIds.length === 0) return [];

  if (country === "all") {
    return (await db
      .select({
        pageId: sql<number | null>`MAX(${gscDailyPage.pageId})`,
        pageUrl: sql<string>`${gscDailyPage.pageUrl}`,
        clicks: sql<number>`SUM(${gscDailyPage.clicks})`,
        impressions: sql<number>`SUM(${gscDailyPage.impressions})`,
        position: sql<
          number | null
        >`SUM(${gscDailyPage.position} * CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END) * 1.0 / NULLIF(SUM(CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END), 0)`,
        recentWeightedPositionTotal: sql`SUM(CASE WHEN ${gscDailyPage.date} >= ${recentSince} THEN ${gscDailyPage.position} * CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END ELSE 0 END)`,
        recentWeightTotal: sql`SUM(CASE WHEN ${gscDailyPage.date} >= ${recentSince} THEN CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END ELSE 0 END)`,
        previousWeightedPositionTotal: sql`SUM(CASE WHEN ${gscDailyPage.date} >= ${previousSince} AND ${gscDailyPage.date} < ${recentSince} THEN ${gscDailyPage.position} * CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END ELSE 0 END)`,
        previousWeightTotal: sql`SUM(CASE WHEN ${gscDailyPage.date} >= ${previousSince} AND ${gscDailyPage.date} < ${recentSince} THEN CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END ELSE 0 END)`,
      })
      .from(gscDailyPage)
      .where(
        and(
          inArray(gscDailyPage.projectGscPropertyId, propertyIds),
          gte(gscDailyPage.date, startDate),
          lte(gscDailyPage.date, endDate),
        ),
      )
      .groupBy(sql`${gscDailyPage.pageUrl}`)
      .orderBy(sql`SUM(${gscDailyPage.clicks}) DESC`)
      .execute()) as CanonicalPageMetricRow[];
  }

  return (await db
    .select({
      pageId: sql<number | null>`MAX(${gscDailyPageCountry.pageId})`,
      pageUrl: sql<string>`${gscDailyPageCountry.pageUrl}`,
      clicks: sql<number>`SUM(${gscDailyPageCountry.clicks})`,
      impressions: sql<number>`SUM(${gscDailyPageCountry.impressions})`,
      position: sql<
        number | null
      >`SUM(${gscDailyPageCountry.position} * CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END) * 1.0 / NULLIF(SUM(CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END), 0)`,
      recentWeightedPositionTotal: sql`SUM(CASE WHEN ${gscDailyPageCountry.date} >= ${recentSince} THEN ${gscDailyPageCountry.position} * CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END ELSE 0 END)`,
      recentWeightTotal: sql`SUM(CASE WHEN ${gscDailyPageCountry.date} >= ${recentSince} THEN CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END ELSE 0 END)`,
      previousWeightedPositionTotal: sql`SUM(CASE WHEN ${gscDailyPageCountry.date} >= ${previousSince} AND ${gscDailyPageCountry.date} < ${recentSince} THEN ${gscDailyPageCountry.position} * CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END ELSE 0 END)`,
      previousWeightTotal: sql`SUM(CASE WHEN ${gscDailyPageCountry.date} >= ${previousSince} AND ${gscDailyPageCountry.date} < ${recentSince} THEN CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END ELSE 0 END)`,
    })
    .from(gscDailyPageCountry)
    .where(
      and(
        inArray(gscDailyPageCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyPageCountry.date, startDate),
        lte(gscDailyPageCountry.date, endDate),
        eq(gscDailyPageCountry.country, country),
      ),
    )
    .groupBy(sql`${gscDailyPageCountry.pageUrl}`)
    .orderBy(sql`SUM(${gscDailyPageCountry.clicks}) DESC`)
    .execute()) as CanonicalPageMetricRow[];
}

export type PageTrendRow = {
  date: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
};

/**
 * Daily trend for a resolved set of matched pages (identified by either id or
 * URL — equivalent-URL resolution is a service-layer concern, done by the
 * caller before this repository is invoked). Consumed by
 * `fetchPageGroupTrendRows`. Returns `[]` without querying when both
 * `pageIds` and `pageUrls` are empty.
 */
export async function pageTrendRowsByPages(
  propertyIds: number[],
  country: string,
  startDate: string,
  endDate: string,
  pageIds: number[],
  pageUrls: string[],
): Promise<PageTrendRow[]> {
  if (propertyIds.length === 0) return [];
  if (pageIds.length === 0 && pageUrls.length === 0) return [];

  if (country === "all") {
    const pagePredicate =
      pageIds.length > 0 && pageUrls.length > 0
        ? or(
            inArray(gscDailyPage.pageId, pageIds),
            inArray(gscDailyPage.pageUrl, pageUrls),
          )
        : pageIds.length > 0
          ? inArray(gscDailyPage.pageId, pageIds)
          : inArray(gscDailyPage.pageUrl, pageUrls);

    return (await db
      .select({
        date: sql<string>`${gscDailyPage.date}`,
        clicks: sql`SUM(${gscDailyPage.clicks})`,
        impressions: sql`SUM(${gscDailyPage.impressions})`,
        position: sql`
          SUM(${gscDailyPage.position} * CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END) * 1.0 /
          NULLIF(SUM(CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END), 0)
        `,
      })
      .from(gscDailyPage)
      .where(
        and(
          inArray(gscDailyPage.projectGscPropertyId, propertyIds),
          gte(gscDailyPage.date, startDate),
          lte(gscDailyPage.date, endDate),
          pagePredicate,
        ),
      )
      .groupBy(sql`${gscDailyPage.date}`)
      .orderBy(sql`${gscDailyPage.date} ASC`)
      .execute()) as PageTrendRow[];
  }

  const pageCountryPredicate =
    pageIds.length > 0 && pageUrls.length > 0
      ? or(
          inArray(gscDailyPageCountry.pageId, pageIds),
          inArray(gscDailyPageCountry.pageUrl, pageUrls),
        )
      : pageIds.length > 0
        ? inArray(gscDailyPageCountry.pageId, pageIds)
        : inArray(gscDailyPageCountry.pageUrl, pageUrls);

  return (await db
    .select({
      date: sql<string>`${gscDailyPageCountry.date}`,
      clicks: sql`SUM(${gscDailyPageCountry.clicks})`,
      impressions: sql`SUM(${gscDailyPageCountry.impressions})`,
      position: sql`
        SUM(${gscDailyPageCountry.position} * CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END) * 1.0 /
        NULLIF(SUM(CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END), 0)
      `,
    })
    .from(gscDailyPageCountry)
    .where(
      and(
        inArray(gscDailyPageCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyPageCountry.date, startDate),
        lte(gscDailyPageCountry.date, endDate),
        eq(gscDailyPageCountry.country, country),
        pageCountryPredicate,
      ),
    )
    .groupBy(sql`${gscDailyPageCountry.date}`)
    .orderBy(sql`${gscDailyPageCountry.date} ASC`)
    .execute()) as PageTrendRow[];
}
