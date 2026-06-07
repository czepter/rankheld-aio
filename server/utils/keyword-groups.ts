/**
 * Server helpers for keyword groups.
 *
 * The OOM-safe flow lives here: rules are matched in JS against the small
 * `keywordQueries` set (loadKeywordQueryCandidates), and only the resulting,
 * capped set of query strings is pushed into a bounded `query IN (...)`
 * aggregation over the GSC hypertables. No LIKE/regex ever touches gsc_*.
 */
import type { H3Event } from "h3";
import { db } from "#server/db";
import { withDbRetry } from "./db-retry";
import { HISTORICAL_PAGE_LOOKBACK_DAYS, subtractDaysIso } from "./date-window";
import {
  gscDailyQuery,
  gscDailyQueryCountry,
  gscDailyQueryPage,
  keywordGroupRules,
  keywordGroups,
  keywordQueries,
  projectGscProperties,
  projects,
} from "#server/db/schema.postgres";
import { and, desc, eq, gte, inArray, lt, lte, sql } from "drizzle-orm";
import { auth } from "#server/utils/auth";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import type { SuggestionInputQuery } from "~~/shared/utils/keyword-group-suggestions";
import {
  countRuleTreeLeaves,
  filterQueriesByRuleNodes,
  flattenRuleTreeToLeafRules,
  isKeywordGroupRuleMode,
  type KeywordGroupRule,
  type KeywordGroupRuleMode,
  toKeywordGroupRuleNodes,
  type KeywordGroupRuleTreeNode,
} from "~~/shared/utils/keyword-group-match";
import type {
  KeywordGroupDetail,
  KeywordGroupRuleDto,
  KeywordGroupRuleNodeDto,
  KeywordGroupSummary,
} from "~~/shared/types/keyword-groups";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import {
  aggregateKeywordGroupMetrics,
  type KeywordGroupQueryMetricRow,
} from "#server/utils/project-group-detail";
import type { DailyProjectPageRow } from "#server/utils/project-pages";
import type {
  DailyProjectQueryTrendRow,
  HistoricalProjectQueryPageRow,
} from "#server/utils/project-query-detail";

/**
 * Resolve the session + project for a `/api/projects/[cuid]/...` request,
 * enforcing that the signed-in user owns the project. 401 if unauthenticated,
 * 404 if the project does not exist or is not owned (same as the other endpoints).
 */
export async function resolveOwnedProject(event: H3Event) {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const cuid = getRouterParam(event, "cuid");
  if (!cuid) throw createError({ statusCode: 404 });

  const rows = await db
    .select({ id: sql<number>`${projects.id}` })
    .from(projects)
    .where(and(eq(projects.cuid, cuid), eq(projects.userId, session.user.id)))
    .limit(1)
    .execute();
  const project = rows[0];
  if (!project) throw createError({ statusCode: 404 });

  return { project, userId: session.user.id };
}

export type KeywordGroupRuleRecord = {
  id: number;
  cuid: string;
  mode: string;
  term: string;
  normalizedTerm: string;
};

export type KeywordGroupRecord = {
  id: number;
  cuid: string;
  name: string;
  rules: KeywordGroupRuleRecord[];
};

export type KeywordQueryCandidate = {
  query: string;
  normalizedQuery: string;
  cuid: string;
};

/** Load every group for a project together with its rules. */
export async function loadKeywordGroupsWithRules(
  projectId: number,
): Promise<KeywordGroupRecord[]> {
  const groupRows = await db
    .select()
    .from(keywordGroups)
    .where(eq(keywordGroups.projectId, projectId))
    .execute();
  if (groupRows.length === 0) return [];

  const ruleRows = await db
    .select()
    .from(keywordGroupRules)
    .where(
      inArray(
        keywordGroupRules.groupId,
        groupRows.map((group) => group.id),
      ),
    )
    .execute();

  const rulesByGroup = new Map<number, KeywordGroupRuleRecord[]>();
  for (const rule of ruleRows) {
    const list = rulesByGroup.get(rule.groupId) ?? [];
    list.push({
      id: rule.id,
      cuid: rule.cuid,
      mode: rule.mode,
      term: rule.term,
      normalizedTerm: rule.normalizedTerm,
    });
    rulesByGroup.set(rule.groupId, list);
  }

  return groupRows.map((group) => ({
    id: group.id,
    cuid: group.cuid,
    name: group.name,
    rules: rulesByGroup.get(group.id) ?? [],
  }));
}

/** Load a single group (by cuid, scoped to the project) with its rules. */
export async function loadKeywordGroupByCuid(
  projectId: number,
  cuid: string,
): Promise<KeywordGroupRecord | null> {
  const groupRows = await db
    .select()
    .from(keywordGroups)
    .where(
      and(eq(keywordGroups.projectId, projectId), eq(keywordGroups.cuid, cuid)),
    )
    .limit(1)
    .execute();
  const group = groupRows[0];
  if (!group) return null;

  const ruleRows = await db
    .select()
    .from(keywordGroupRules)
    .where(eq(keywordGroupRules.groupId, group.id))
    .execute();

  return {
    id: group.id,
    cuid: group.cuid,
    name: group.name,
    rules: ruleRows.map((rule) => ({
      id: rule.id,
      cuid: rule.cuid,
      mode: rule.mode,
      term: rule.term,
      normalizedTerm: rule.normalizedTerm,
    })),
  };
}

/** GSC property ids attached to the project (used to scope hypertable reads). */
export async function loadProjectPropertyIds(
  projectId: number,
): Promise<number[]> {
  const rows = await db
    .select({ id: sql<number>`${projectGscProperties.id}` })
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, projectId))
    .execute();
  return rows.map((row) => row.id);
}

/** Project's deduped queries, already carrying their stored normalized form. */
export async function loadKeywordQueryCandidates(
  projectId: number,
): Promise<KeywordQueryCandidate[]> {
  return db
    .select({
      query: sql<string>`${keywordQueries.query}`,
      normalizedQuery: sql<string>`${keywordQueries.normalizedQuery}`,
      cuid: sql<string>`${keywordQueries.cuid}`,
    })
    .from(keywordQueries)
    .where(eq(keywordQueries.projectId, projectId))
    .execute();
}

/** DB rule records → matcher rules (drops any unknown mode defensively). */
export function toMatcherRules(
  rules: readonly KeywordGroupRuleRecord[],
): KeywordGroupRule[] {
  return flattenRuleTreeToLeafRules(toKeywordGroupRuleNodes(rules));
}

export function toKeywordGroupRuleDtos(
  rules: readonly KeywordGroupRuleRecord[],
): KeywordGroupRuleDto[] {
  const rows: KeywordGroupRuleDto[] = [];

  const collectLeaves = (node: KeywordGroupRuleTreeNode, id: string): void => {
    if (node.kind === "rule") {
      rows.push({
        id,
        mode: node.mode as KeywordGroupRuleMode,
        term: node.term,
        not: node.not,
      });
      return;
    }

    node.rules.forEach((child, index) => {
      collectLeaves(child, `${id}-${index}`);
    });
  };

  for (const rule of rules) {
    if (isKeywordGroupRuleMode(rule.mode)) {
      rows.push({
        id: rule.cuid,
        mode: rule.mode as KeywordGroupRuleMode,
        term: rule.term,
        not: undefined,
      });
      continue;
    }

    for (const node of toKeywordGroupRuleNodes([rule])) {
      collectLeaves(node, rule.cuid);
    }
  }

  return rows;
}

function toKeywordGroupRuleNodeDtos(
  nodes: readonly KeywordGroupRuleTreeNode[],
  idPrefix: string,
): KeywordGroupRuleNodeDto[] {
  return nodes.map((node, index) => {
    const baseId = `${idPrefix}-${index}`;

    if (node.kind === "rule") {
      return {
        id: baseId,
        mode: node.mode as KeywordGroupRuleMode,
        term: node.term,
        not: node.not,
      };
    }

    return {
      id: baseId,
      kind: "group",
      operator: node.operator,
      not: node.not,
      rules: toKeywordGroupRuleNodeDtos(node.rules, baseId),
    };
  });
}

export function matchGroupQueries(
  group: KeywordGroupRecord,
  candidates: readonly KeywordQueryCandidate[],
) {
  return filterQueriesByRuleNodes(
    candidates,
    toKeywordGroupRuleNodes(group.rules),
  );
}

function changeWindowDates() {
  const now = new Date();
  const sevenDaysAgo = new Date(now);
  sevenDaysAgo.setDate(now.getDate() - 7);
  const fourteenDaysAgo = new Date(now);
  fourteenDaysAgo.setDate(now.getDate() - 14);
  return {
    sevenDaysAgoStr: sevenDaysAgo.toISOString().split("T")[0] as string,
    fourteenDaysAgoStr: fourteenDaysAgo.toISOString().split("T")[0] as string,
  };
}

/**
 * One bounded aggregation pass: per matched query, the summed metrics plus the
 * weighted-position numerator/denominator for the full window and the recent /
 * previous change windows. Combine per group with aggregateKeywordGroupMetrics.
 */
export async function fetchKeywordGroupQueryMetrics(args: {
  propertyIds: number[];
  filters: ProjectPerformanceRequestFilters;
  queries: string[];
}): Promise<Map<string, KeywordGroupQueryMetricRow>> {
  const { propertyIds, filters, queries } = args;
  if (queries.length === 0 || propertyIds.length === 0) return new Map();

  const { sevenDaysAgoStr, fourteenDaysAgoStr } = changeWindowDates();

  const rows = (await withDbRetry(async () =>
    filters.country === "all"
      ? await db
          .select({
            query: sql<string>`${gscDailyQuery.query}`,
            clicks: sql<number>`SUM(${gscDailyQuery.clicks})`,
            impressions: sql<number>`SUM(${gscDailyQuery.impressions})`,
            positionWeightedTotal: sql<number>`SUM(${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END)`,
            positionWeight: sql<number>`SUM(CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END)`,
            recentWeightedTotal: sql<number>`SUM(CASE WHEN ${gscDailyQuery.date} >= ${sevenDaysAgoStr} THEN ${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END ELSE 0 END)`,
            recentWeight: sql<number>`SUM(CASE WHEN ${gscDailyQuery.date} >= ${sevenDaysAgoStr} THEN CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END ELSE 0 END)`,
            previousWeightedTotal: sql<number>`SUM(CASE WHEN ${gscDailyQuery.date} >= ${fourteenDaysAgoStr} AND ${gscDailyQuery.date} < ${sevenDaysAgoStr} THEN ${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END ELSE 0 END)`,
            previousWeight: sql<number>`SUM(CASE WHEN ${gscDailyQuery.date} >= ${fourteenDaysAgoStr} AND ${gscDailyQuery.date} < ${sevenDaysAgoStr} THEN CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END ELSE 0 END)`,
          })
          .from(gscDailyQuery)
          .where(
            and(
              inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
              gte(gscDailyQuery.date, filters.startDate),
              lte(gscDailyQuery.date, filters.endDate),
              inArray(gscDailyQuery.query, queries),
            ),
          )
          .groupBy(sql`${gscDailyQuery.query}`)
          .execute()
      : await db
          .select({
            query: sql<string>`${gscDailyQueryCountry.query}`,
            clicks: sql<number>`SUM(${gscDailyQueryCountry.clicks})`,
            impressions: sql<number>`SUM(${gscDailyQueryCountry.impressions})`,
            positionWeightedTotal: sql<number>`SUM(${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END)`,
            positionWeight: sql<number>`SUM(CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END)`,
            recentWeightedTotal: sql<number>`SUM(CASE WHEN ${gscDailyQueryCountry.date} >= ${sevenDaysAgoStr} THEN ${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END ELSE 0 END)`,
            recentWeight: sql<number>`SUM(CASE WHEN ${gscDailyQueryCountry.date} >= ${sevenDaysAgoStr} THEN CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END ELSE 0 END)`,
            previousWeightedTotal: sql<number>`SUM(CASE WHEN ${gscDailyQueryCountry.date} >= ${fourteenDaysAgoStr} AND ${gscDailyQueryCountry.date} < ${sevenDaysAgoStr} THEN ${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END ELSE 0 END)`,
            previousWeight: sql<number>`SUM(CASE WHEN ${gscDailyQueryCountry.date} >= ${fourteenDaysAgoStr} AND ${gscDailyQueryCountry.date} < ${sevenDaysAgoStr} THEN CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END ELSE 0 END)`,
          })
          .from(gscDailyQueryCountry)
          .where(
            and(
              inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyQueryCountry.date, filters.startDate),
              lte(gscDailyQueryCountry.date, filters.endDate),
              eq(gscDailyQueryCountry.country, filters.country),
              inArray(gscDailyQueryCountry.query, queries),
            ),
          )
          .groupBy(sql`${gscDailyQueryCountry.query}`)
          .execute(),
  )) as KeywordGroupQueryMetricRow[];

  return new Map(rows.map((row) => [row.query, row]));
}

/**
 * Distinct (query, pageUrl) pairs for the matched set in the window. The caller
 * folds these per group into a distinct-page count. One bounded
 * `query IN (...)` pass over the query/page hypertable (country-agnostic, same
 * as the detail endpoint's page roll-up).
 */
export async function fetchKeywordGroupQueryPagePairs(args: {
  propertyIds: number[];
  queries: string[];
  startDate: string;
  endDate: string;
}): Promise<{ query: string; pageUrl: string }[]> {
  const { propertyIds, queries, startDate, endDate } = args;
  if (queries.length === 0 || propertyIds.length === 0) return [];

  return (await withDbRetry(async () =>
    db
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
      .groupBy(
        sql`${gscDailyQueryPage.query}`,
        sql`${gscDailyQueryPage.pageUrl}`,
      )
      .execute(),
  )) as { query: string; pageUrl: string }[];
}

/**
 * Subset of `queries` that had any impressions in the window (period-active).
 * Used to compute the active-keyword delta vs the previous window. One bounded
 * `query IN (...)` pass; `HAVING SUM(impressions) > 0` keeps it server-side.
 */
export async function fetchActiveQueries(args: {
  propertyIds: number[];
  country: string;
  queries: string[];
  startDate: string;
  endDate: string;
}): Promise<Set<string>> {
  const { propertyIds, country, queries, startDate, endDate } = args;
  if (queries.length === 0 || propertyIds.length === 0) return new Set();

  const rows = (await withDbRetry(async () =>
    country === "all"
      ? await db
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
          .execute()
      : await db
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
          .execute(),
  )) as { query: string }[];

  return new Set(rows.map((row) => row.query));
}

/** Daily group trend over the matched query set (summed per date). */
export async function fetchKeywordGroupTrendRows(args: {
  propertyIds: number[];
  country: string;
  queries: string[];
  startDate: string;
  endDate: string;
}): Promise<DailyProjectQueryTrendRow[]> {
  const { propertyIds, country, queries, startDate, endDate } = args;
  if (queries.length === 0 || propertyIds.length === 0) return [];

  return (await withDbRetry(async () =>
    country === "all"
      ? await db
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
          .execute()
      : await db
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
          .execute(),
  )) as DailyProjectQueryTrendRow[];
}

/** Ranking pages for the matched query set, summed per page URL. */
export async function fetchKeywordGroupPageRows(args: {
  propertyIds: number[];
  queries: string[];
  startDate: string;
  endDate: string;
}): Promise<DailyProjectPageRow[]> {
  const { propertyIds, queries, startDate, endDate } = args;
  if (queries.length === 0 || propertyIds.length === 0) return [];

  return (await withDbRetry(async () =>
    db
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
      .execute(),
  )) as DailyProjectPageRow[];
}

/** Pages that ranked for the matched set before the current window (per page/day). */
export async function fetchKeywordGroupHistoricalPageRows(args: {
  propertyIds: number[];
  queries: string[];
  beforeDate: string;
}): Promise<HistoricalProjectQueryPageRow[]> {
  const { propertyIds, queries, beforeDate } = args;
  if (queries.length === 0 || propertyIds.length === 0) return [];

  return (await withDbRetry(async () =>
    db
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
          gte(
            gscDailyQueryPage.date,
            subtractDaysIso(beforeDate, HISTORICAL_PAGE_LOOKBACK_DAYS),
          ),
          lt(gscDailyQueryPage.date, beforeDate),
          inArray(gscDailyQueryPage.query, queries),
        ),
      )
      .groupBy(
        sql`${gscDailyQueryPage.pageUrl}`,
        sql`${gscDailyQueryPage.date}`,
      )
      .execute(),
  )) as HistoricalProjectQueryPageRow[];
}

/**
 * Per-query clicks/impressions for the project's top queries in the window,
 * normalized — the input for the suggestion engine. Bounded by `limit` so token
 * mining never pulls an unbounded set out of the hypertable.
 */
export async function fetchProjectQuerySuggestionInputs(args: {
  propertyIds: number[];
  filters: ProjectPerformanceRequestFilters;
  limit?: number;
}): Promise<SuggestionInputQuery[]> {
  const { propertyIds, filters, limit = 2000 } = args;
  if (propertyIds.length === 0) return [];

  const rows = (await withDbRetry(async () =>
    filters.country === "all"
      ? await db
          .select({
            query: sql<string>`${gscDailyQuery.query}`,
            clicks: sql<number>`SUM(${gscDailyQuery.clicks})`,
            impressions: sql<number>`SUM(${gscDailyQuery.impressions})`,
          })
          .from(gscDailyQuery)
          .where(
            and(
              inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
              gte(gscDailyQuery.date, filters.startDate),
              lte(gscDailyQuery.date, filters.endDate),
            ),
          )
          .groupBy(sql`${gscDailyQuery.query}`)
          .orderBy(desc(sql`SUM(${gscDailyQuery.clicks})`))
          .limit(limit)
          .execute()
      : await db
          .select({
            query: sql<string>`${gscDailyQueryCountry.query}`,
            clicks: sql<number>`SUM(${gscDailyQueryCountry.clicks})`,
            impressions: sql<number>`SUM(${gscDailyQueryCountry.impressions})`,
          })
          .from(gscDailyQueryCountry)
          .where(
            and(
              inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyQueryCountry.date, filters.startDate),
              lte(gscDailyQueryCountry.date, filters.endDate),
              eq(gscDailyQueryCountry.country, filters.country),
            ),
          )
          .groupBy(sql`${gscDailyQueryCountry.query}`)
          .orderBy(desc(sql`SUM(${gscDailyQueryCountry.clicks})`))
          .limit(limit)
          .execute(),
  )) as { query: string; clicks: unknown; impressions: unknown }[];

  return rows.map((row) => ({
    normalizedQuery: normalizeProjectKeywordQuery(row.query),
    clicks: Number(row.clicks ?? 0),
    impressions: Number(row.impressions ?? 0),
  }));
}

/** Build a list-row summary for a group from the shared per-query metric map. */
export function buildKeywordGroupSummary(args: {
  group: KeywordGroupRecord;
  matched: readonly KeywordQueryCandidate[];
  capped: boolean;
  metricsByQuery: Map<string, KeywordGroupQueryMetricRow>;
}): KeywordGroupSummary {
  const { group, matched, capped, metricsByQuery } = args;
  const rows = matched
    .map((candidate) => metricsByQuery.get(candidate.query))
    .filter((row): row is KeywordGroupQueryMetricRow => row !== undefined);
  const metrics = aggregateKeywordGroupMetrics(rows);
  const ruleTree = toKeywordGroupRuleNodeDtos(
    toKeywordGroupRuleNodes(group.rules),
    group.cuid,
  );

  return {
    id: group.cuid,
    name: group.name,
    ruleCount: countRuleTreeLeaves(toKeywordGroupRuleNodes(group.rules)),
    rules: toKeywordGroupRuleDtos(group.rules),
    ruleTree,
    matchedQueryCount: matched.length,
    capped,
    ...metrics,
  };
}

export function buildKeywordGroupDetail(args: {
  group: KeywordGroupRecord;
  matched: readonly KeywordQueryCandidate[];
  capped: boolean;
  metricsByQuery: Map<string, KeywordGroupQueryMetricRow>;
}): KeywordGroupDetail {
  // KeywordGroupDetail === KeywordGroupSummary (rules + ruleTree are on both).
  return buildKeywordGroupSummary(args);
}
