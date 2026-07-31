import * as keywordGroupRepo from "#server/repositories/keyword-group.repo";
import { withDbRetry } from "#server/utils/db-retry";
import {
  HISTORICAL_PAGE_LOOKBACK_DAYS,
  subtractDaysIso,
} from "#server/utils/date-window";
import {
  aggregateKeywordGroupMetrics,
  type KeywordGroupQueryMetricRow,
} from "#server/utils/project-group-detail";
import type { DailyProjectPageRow } from "#server/utils/project-pages";
import type {
  DailyProjectQueryTrendRow,
  HistoricalProjectQueryPageRow,
} from "#server/utils/project-query-detail";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import type { SuggestionInputQuery } from "~~/shared/utils/keyword-group-suggestions";
import {
  countRuleTreeLeaves,
  filterQueriesByRuleNodes,
  flattenRuleTreeToLeafRules,
  isKeywordGroupRuleMode,
  toKeywordGroupRuleNodes,
  type KeywordGroupRule,
  type KeywordGroupRuleMode,
  type KeywordGroupRuleTreeNode,
} from "~~/shared/utils/keyword-group-match";
import type {
  KeywordGroupDetail,
  KeywordGroupRuleDto,
  KeywordGroupRuleNodeDto,
  KeywordGroupSummary,
} from "~~/shared/types/keyword-groups";

/**
 * Shared read-side pieces for the keyword-groups service, relocated from
 * server/utils/keyword-groups.ts (Task 4 of the sub-project 4 plan) with
 * database calls routed through server/repositories/keyword-group.repo.ts.
 * The matchers and DTO builders below are moved UNCHANGED — only the
 * persistence layer changed.
 */

export type KeywordGroupRuleRecord = keywordGroupRepo.KeywordGroupRuleRow;

export type KeywordGroupRecord = {
  id: number;
  cuid: string;
  name: string;
  rules: KeywordGroupRuleRecord[];
};

export type KeywordQueryCandidate = keywordGroupRepo.KeywordQueryCandidateRow;

/** Load a single group (by cuid, scoped to the project) with its rules. */
export async function loadKeywordGroupByCuid(
  projectId: number,
  cuid: string,
): Promise<KeywordGroupRecord | null> {
  const group = await keywordGroupRepo.findGroupByProjectAndCuid(
    projectId,
    cuid,
  );
  if (!group) return null;

  const rules = await keywordGroupRepo.listRulesByGroupId(group.id);

  return {
    id: group.id,
    cuid: group.cuid,
    name: group.name,
    rules,
  };
}

/**
 * Load every group for a project together with its rules. Relocated from
 * server/utils/keyword-groups.ts's `loadKeywordGroupsWithRules` (the plural
 * counterpart of `loadKeywordGroupByCuid` above) with persistence routed
 * through `keywordGroupRepo.listGroupsByProject` + `listRulesByGroupIds`.
 */
export async function loadKeywordGroupsWithRules(
  projectId: number,
): Promise<KeywordGroupRecord[]> {
  const groupRows = await keywordGroupRepo.listGroupsByProject(projectId);
  if (groupRows.length === 0) return [];

  const ruleRows = await keywordGroupRepo.listRulesByGroupIds(
    groupRows.map((group) => group.id),
  );

  const rulesByGroup = new Map<number, KeywordGroupRuleRecord[]>();
  for (const rule of ruleRows) {
    const list = rulesByGroup.get(rule.groupId) ?? [];
    list.push(rule);
    rulesByGroup.set(rule.groupId, list);
  }

  return groupRows.map((group) => ({
    id: group.id,
    cuid: group.cuid,
    name: group.name,
    rules: rulesByGroup.get(group.id) ?? [],
  }));
}

/** GSC property ids attached to the project (used to scope hypertable reads). */
export async function loadProjectPropertyIds(
  projectId: number,
): Promise<number[]> {
  return keywordGroupRepo.listProjectGscPropertyIds(projectId);
}

/** Project's deduped queries, already carrying their stored normalized form. */
export async function loadKeywordQueryCandidates(
  projectId: number,
): Promise<KeywordQueryCandidate[]> {
  return keywordGroupRepo.listQueryCandidatesByProject(projectId);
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

/**
 * The recent (last 7 days) / previous (days 7-14) change-window boundaries
 * used by the group metric aggregates. Moved from the module-level
 * `changeWindowDates()` closure in server/utils/keyword-groups.ts, which
 * derived `new Date()` directly — now threaded through the single `now` clock
 * passed down from the endpoint's service call, per the service-layer
 * convention (see server/services/performance/overview.ts).
 */
export function changeWindowDates(now: Date) {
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
  now?: Date;
}): Promise<Map<string, KeywordGroupQueryMetricRow>> {
  const { propertyIds, filters, queries, now = new Date() } = args;
  if (queries.length === 0 || propertyIds.length === 0) return new Map();

  const { sevenDaysAgoStr, fourteenDaysAgoStr } = changeWindowDates(now);

  const rows = await keywordGroupRepo.queryMetricsByQueries(
    propertyIds,
    filters.country,
    filters.startDate,
    filters.endDate,
    queries,
    sevenDaysAgoStr,
    fourteenDaysAgoStr,
  );

  return new Map(rows.map((row) => [row.query, row]));
}

/**
 * Daily group trend over the matched query set (summed per date). Relocated
 * from server/utils/keyword-groups.ts's `fetchKeywordGroupTrendRows`, with
 * persistence routed through `keywordGroupRepo.trendRowsByQueries`. Kept
 * wrapped in `withDbRetry` — the endpoints this backs (groups/index.get,
 * page-groups list/detail) characterize the retry-on-transient-503 behavior.
 */
export async function fetchKeywordGroupTrendRows(args: {
  propertyIds: number[];
  country: string;
  queries: string[];
  startDate: string;
  endDate: string;
}): Promise<DailyProjectQueryTrendRow[]> {
  const { propertyIds, country, queries, startDate, endDate } = args;
  if (queries.length === 0 || propertyIds.length === 0) return [];

  return (await withDbRetry(() =>
    keywordGroupRepo.trendRowsByQueries(
      propertyIds,
      country,
      queries,
      startDate,
      endDate,
    ),
  )) as DailyProjectQueryTrendRow[];
}

/**
 * Ranking pages for the matched query set, summed per page URL. Relocated
 * from server/utils/keyword-groups.ts's `fetchKeywordGroupPageRows`.
 */
export async function fetchKeywordGroupPageRows(args: {
  propertyIds: number[];
  queries: string[];
  startDate: string;
  endDate: string;
}): Promise<DailyProjectPageRow[]> {
  const { propertyIds, queries, startDate, endDate } = args;
  if (queries.length === 0 || propertyIds.length === 0) return [];

  return (await withDbRetry(() =>
    keywordGroupRepo.pageRowsByQueries(
      propertyIds,
      queries,
      startDate,
      endDate,
    ),
  )) as DailyProjectPageRow[];
}

/**
 * Pages that ranked for the matched set before the current window (per
 * page/day). Relocated from server/utils/keyword-groups.ts's
 * `fetchKeywordGroupHistoricalPageRows` — the `subtractDaysIso` lower-bound
 * computation stays here (a service-layer concern per the repo's doc
 * comment), the repository only enforces `[startDate, beforeDate)`.
 */
export async function fetchKeywordGroupHistoricalPageRows(args: {
  propertyIds: number[];
  queries: string[];
  beforeDate: string;
}): Promise<HistoricalProjectQueryPageRow[]> {
  const { propertyIds, queries, beforeDate } = args;
  if (queries.length === 0 || propertyIds.length === 0) return [];

  return (await withDbRetry(() =>
    keywordGroupRepo.historicalPageRowsByQueries(
      propertyIds,
      subtractDaysIso(beforeDate, HISTORICAL_PAGE_LOOKBACK_DAYS),
      beforeDate,
      queries,
    ),
  )) as HistoricalProjectQueryPageRow[];
}

/**
 * Per-query clicks/impressions for the project's top queries in the window,
 * normalized — the input for the suggestion engine. Bounded by `limit` so
 * token mining never pulls an unbounded set out of the hypertable. Relocated
 * from server/utils/keyword-groups.ts's `fetchProjectQuerySuggestionInputs`.
 */
export async function fetchProjectQuerySuggestionInputs(args: {
  propertyIds: number[];
  filters: ProjectPerformanceRequestFilters;
  limit?: number;
}): Promise<SuggestionInputQuery[]> {
  const { propertyIds, filters, limit = 2000 } = args;
  if (propertyIds.length === 0) return [];

  const rows = await withDbRetry(() =>
    keywordGroupRepo.querySuggestionInputRows(
      propertyIds,
      filters.country,
      filters.startDate,
      filters.endDate,
      limit,
    ),
  );

  return rows.map((row) => ({
    normalizedQuery: normalizeProjectKeywordQuery(row.query),
    clicks: Number(row.clicks ?? 0),
    impressions: Number(row.impressions ?? 0),
  }));
}

/**
 * Distinct (query, pageUrl) pairs for the matched set in the window. The
 * caller folds these per group into a distinct-page count. Relocated from
 * server/utils/keyword-group-list-metrics.ts's
 * `fetchKeywordGroupQueryPagePairs`.
 */
export async function fetchKeywordGroupQueryPagePairs(args: {
  propertyIds: number[];
  queries: string[];
  startDate: string;
  endDate: string;
}): Promise<{ query: string; pageUrl: string }[]> {
  const { propertyIds, queries, startDate, endDate } = args;
  if (queries.length === 0 || propertyIds.length === 0) return [];

  return await withDbRetry(() =>
    keywordGroupRepo.queryPagePairsByQueries(
      propertyIds,
      queries,
      startDate,
      endDate,
    ),
  );
}

/**
 * Subset of `queries` that had any impressions in the window
 * (period-active). Relocated from
 * server/utils/keyword-group-list-metrics.ts's `fetchActiveQueries`.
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

  const rows = await withDbRetry(() =>
    keywordGroupRepo.activeQueryRowsByQueries(
      propertyIds,
      country,
      queries,
      startDate,
      endDate,
    ),
  );

  return new Set(rows.map((row) => row.query));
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
