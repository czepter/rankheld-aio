import * as keywordGroupRepo from "#server/repositories/keyword-group.repo";
import {
  aggregateKeywordGroupMetrics,
  type KeywordGroupQueryMetricRow,
} from "#server/utils/project-group-detail";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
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
