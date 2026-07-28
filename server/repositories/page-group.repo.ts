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

export async function listGroupsByProject(projectId: number): Promise<PageGroupRow[]> {
  return db.select().from(pageGroups).where(eq(pageGroups.projectId, projectId));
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
export async function listRulesByGroupIds(groupIds: number[]): Promise<PageGroupRuleRow[]> {
  if (groupIds.length === 0) return [];
  return db.select().from(pageGroupRules).where(inArray(pageGroupRules.groupId, groupIds));
}

/** Rules for a single group. Consumed by `loadPageGroupByCuid`. */
export async function listRulesByGroupId(groupId: number): Promise<PageGroupRuleRow[]> {
  return db.select().from(pageGroupRules).where(eq(pageGroupRules.groupId, groupId));
}

/** Inserts one group. Throws the raw `DrizzleQueryError` on a duplicate `(projectId, name)` — see the frozen 409-dead-code finding from Task 2. */
export async function insertGroup(
  values: NewPageGroupRow,
): Promise<{ id: number; cuid: string }> {
  const rows = await db
    .insert(pageGroups)
    .values(values)
    .returning({ id: pageGroups.id, cuid: pageGroups.cuid });

  return rows[0]!;
}

export async function updateGroupName(id: number, name: string, updatedAt: Date): Promise<void> {
  await db.update(pageGroups).set({ name, updatedAt }).where(eq(pageGroups.id, id));
}

export async function deleteGroupByIdAndProject(id: number, projectId: number): Promise<void> {
  await db
    .delete(pageGroups)
    .where(and(eq(pageGroups.id, id), eq(pageGroups.projectId, projectId)));
}

export async function deleteRulesByGroupId(groupId: number): Promise<void> {
  await db.delete(pageGroupRules).where(eq(pageGroupRules.groupId, groupId));
}

/** Inserts rules, ignoring duplicate `(groupId, field, mode, normalizedTerm)` rows. No-ops on an empty `rules` array without querying. */
export async function insertRulesIgnoringDuplicates(
  rules: NewPageGroupRuleRow[],
): Promise<void> {
  if (rules.length === 0) return;
  await db.insert(pageGroupRules).values(rules).onConflictDoNothing();
}

// ---- GSC group-matching aggregations ------------------------------------

/** GSC property ids attached to the project (used to scope hypertable reads). */
export async function listProjectGscPropertyIds(projectId: number): Promise<number[]> {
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
        position: sql<number | null>`SUM(${gscDailyPage.position} * CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END) * 1.0 / NULLIF(SUM(CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END), 0)`,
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
      position: sql<number | null>`SUM(${gscDailyPageCountry.position} * CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END) * 1.0 / NULLIF(SUM(CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END), 0)`,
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

export type PageTrendRow = { date: string; clicks: unknown; impressions: unknown; position: unknown };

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
        ? or(inArray(gscDailyPage.pageId, pageIds), inArray(gscDailyPage.pageUrl, pageUrls))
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
