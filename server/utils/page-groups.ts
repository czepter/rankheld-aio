import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  gscDailyPage,
  gscDailyPageCountry,
  pageGroupRules,
  pageGroups,
  pages as projectPages,
  projectGscProperties,
} from "#server/db/schema.postgres";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import {
  aggregateProjectPages,
  type DailyProjectPagePerformanceRow,
  type ProjectPageIdentity,
} from "#server/utils/project-pages";
import {
  countPageGroupRuleTreeLeaves,
  filterPagesByRuleNodes,
  isPageGroupRuleField,
  isPageGroupRuleMode,
  toPageGroupRuleNodes,
  type PageGroupMatchCandidate,
  type PageGroupRuleField,
  type PageGroupRuleMode,
  type PageGroupRuleTreeNode,
} from "~~/shared/utils/page-group-match";
import type {
  PageGroupDetail,
  PageGroupPageRow,
  PageGroupRuleDto,
  PageGroupRuleNodeDto,
  PageGroupSummary,
} from "~~/shared/types/page-groups";

export type PageGroupRuleRecord = {
  id: number;
  cuid: string;
  field: string;
  mode: string;
  term: string;
  normalizedTerm: string;
};

export type PageGroupRecord = {
  id: number;
  cuid: string;
  name: string;
  rules: PageGroupRuleRecord[];
};

export type PageGroupPageMetricRow = PageGroupMatchCandidate & {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
  change?: number | null;
};

function calculateTrendWindows() {
  const now = new Date();
  const sevenDaysAgo = new Date(now);
  sevenDaysAgo.setDate(now.getDate() - 7);

  const fourteenDaysAgo = new Date(now);
  fourteenDaysAgo.setDate(now.getDate() - 14);

  return {
    recentSince: sevenDaysAgo.toISOString().split("T")[0] as string,
    previousSince: fourteenDaysAgo.toISOString().split("T")[0] as string,
  };
}

export async function loadPageGroupsWithRules(
  projectId: number,
): Promise<PageGroupRecord[]> {
  const groupRows = await db
    .select()
    .from(pageGroups)
    .where(eq(pageGroups.projectId, projectId))
    .execute();
  if (groupRows.length === 0) return [];

  const ruleRows = await db
    .select()
    .from(pageGroupRules)
    .where(
      inArray(
        pageGroupRules.groupId,
        groupRows.map((group) => group.id),
      ),
    )
    .execute();

  const rulesByGroup = new Map<number, PageGroupRuleRecord[]>();
  for (const rule of ruleRows) {
    const list = rulesByGroup.get(rule.groupId) ?? [];
    list.push({
      id: rule.id,
      cuid: rule.cuid,
      field: rule.field,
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

export async function loadPageGroupByCuid(
  projectId: number,
  cuid: string,
): Promise<PageGroupRecord | null> {
  const groupRows = await db
    .select()
    .from(pageGroups)
    .where(and(eq(pageGroups.projectId, projectId), eq(pageGroups.cuid, cuid)))
    .limit(1)
    .execute();
  const group = groupRows[0];
  if (!group) return null;

  const ruleRows = await db
    .select()
    .from(pageGroupRules)
    .where(eq(pageGroupRules.groupId, group.id))
    .execute();

  return {
    id: group.id,
    cuid: group.cuid,
    name: group.name,
    rules: ruleRows.map((rule) => ({
      id: rule.id,
      cuid: rule.cuid,
      field: rule.field,
      mode: rule.mode,
      term: rule.term,
      normalizedTerm: rule.normalizedTerm,
    })),
  };
}

export async function fetchCanonicalPageGroupMetricRows(args: {
  projectId: number;
  filters: ProjectPerformanceRequestFilters;
}): Promise<PageGroupPageMetricRow[]> {
  const [propertyRows, pageIdentityRows] = await Promise.all([
    db
      .select({ id: sql<number>`${projectGscProperties.id}` })
      .from(projectGscProperties)
      .where(eq(projectGscProperties.projectId, args.projectId))
      .execute(),
    db
      .select()
      .from(projectPages)
      .where(eq(projectPages.projectId, args.projectId))
      .execute(),
  ]);
  const propertyIds = propertyRows.map((row) => row.id);
  const pageIdentities: ProjectPageIdentity[] = pageIdentityRows.map((page) => ({
    id: page.id,
    cuid: page.cuid,
    url: page.url,
    title: page.title,
    canonicalUrl: page.canonicalUrl,
    statusCode: page.statusCode,
  }));

  if (propertyIds.length === 0) return [];

  const { recentSince, previousSince } = calculateTrendWindows();
  const rows =
    args.filters.country === "all"
      ? await db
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
              gte(gscDailyPage.date, args.filters.startDate),
              lte(gscDailyPage.date, args.filters.endDate),
            ),
          )
          .groupBy(sql`${gscDailyPage.pageUrl}`)
          .orderBy(desc(sql`SUM(${gscDailyPage.clicks})`))
          .execute()
      : await db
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
              gte(gscDailyPageCountry.date, args.filters.startDate),
              lte(gscDailyPageCountry.date, args.filters.endDate),
              eq(gscDailyPageCountry.country, args.filters.country),
            ),
          )
          .groupBy(sql`${gscDailyPageCountry.pageUrl}`)
          .orderBy(desc(sql`SUM(${gscDailyPageCountry.clicks})`))
          .execute();

  return aggregateProjectPages(
    rows as DailyProjectPagePerformanceRow[],
    pageIdentities,
  ).map((page) => ({ ...page, change: 0 }));
}

export function toPageGroupRuleDtos(
  rules: readonly PageGroupRuleRecord[],
): PageGroupRuleDto[] {
  const rows: PageGroupRuleDto[] = [];

  const collectLeaves = (node: PageGroupRuleTreeNode, id: string): void => {
    if (node.kind === "rule") {
      rows.push({
        id,
        field: node.field as PageGroupRuleField,
        mode: node.mode as PageGroupRuleMode,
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
    if (isPageGroupRuleField(rule.field) && isPageGroupRuleMode(rule.mode)) {
      rows.push({
        id: rule.cuid,
        field: rule.field,
        mode: rule.mode,
        term: rule.term,
        not: undefined,
      });
      continue;
    }

    for (const node of toPageGroupRuleNodes([rule])) {
      collectLeaves(node, rule.cuid);
    }
  }

  return rows;
}

function nodeDtos(
  nodes: readonly PageGroupRuleTreeNode[],
  idPrefix: string,
): PageGroupRuleNodeDto[] {
  return nodes.map((node, index) => {
    const baseId = `${idPrefix}-${index}`;

    if (node.kind === "rule") {
      return {
        id: baseId,
        kind: "rule",
        field: node.field as PageGroupRuleField,
        mode: node.mode as PageGroupRuleMode,
        term: node.term,
        not: node.not ?? false,
      };
    }

    return {
      kind: "group",
      id: baseId,
      operator: node.operator,
      not: node.not ?? false,
      rules: nodeDtos(node.rules, baseId),
    };
  });
}

export function toPageGroupRuleNodeDtos(
  rules: readonly PageGroupRuleRecord[],
): PageGroupRuleNodeDto[] {
  return nodeDtos(toPageGroupRuleNodes(rules), "rule-tree");
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function weightedAveragePosition(rows: readonly PageGroupPageMetricRow[]) {
  let total = 0;
  let weightTotal = 0;

  for (const row of rows) {
    if (typeof row.position !== "number") continue;
    const weight = Math.max(row.impressions || 0, 1);
    total += row.position * weight;
    weightTotal += weight;
  }

  return weightTotal > 0 ? round2(total / weightTotal) : null;
}

function averageChange(rows: readonly PageGroupPageMetricRow[]) {
  const changes = rows
    .map((row) => row.change)
    .filter((change): change is number => typeof change === "number");
  if (changes.length === 0) return null;

  return round2(changes.reduce((sum, change) => sum + change, 0) / changes.length);
}

export function findMatchingPageGroupPages<T extends PageGroupPageMetricRow>(
  group: PageGroupRecord,
  pages: readonly T[],
) {
  return filterPagesByRuleNodes(pages, toPageGroupRuleNodes(group.rules));
}

export function buildPageGroupSummary(args: {
  group: PageGroupRecord;
  matched: readonly PageGroupPageMetricRow[];
  capped: boolean;
}): PageGroupSummary {
  const clicks = args.matched.reduce((sum, row) => sum + row.clicks, 0);
  const impressions = args.matched.reduce(
    (sum, row) => sum + row.impressions,
    0,
  );

  return {
    id: args.group.cuid,
    name: args.group.name,
    ruleCount: countPageGroupRuleTreeLeaves(toPageGroupRuleNodes(args.group.rules)),
    matchedPageCount: args.matched.length,
    capped: args.capped,
    clicks,
    impressions,
    ctr: impressions > 0 ? round2((clicks / impressions) * 100) : 0,
    position: weightedAveragePosition(args.matched),
    change: averageChange(args.matched),
    rules: toPageGroupRuleDtos(args.group.rules),
    ruleTree: toPageGroupRuleNodeDtos(args.group.rules),
  };
}

export function buildPageGroupDetail(args: {
  group: PageGroupRecord;
  matched: readonly PageGroupPageMetricRow[];
  capped: boolean;
}): PageGroupDetail {
  return buildPageGroupSummary(args);
}

export function toPageGroupPageRows(
  pages: readonly PageGroupPageMetricRow[],
): PageGroupPageRow[] {
  return pages.map((page) => ({
    id: page.id,
    url: page.url,
    title: page.title,
    clicks: page.clicks,
    impressions: page.impressions,
    ctr: page.ctr,
    position: page.position,
    change: page.change,
  }));
}
