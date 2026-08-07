import type {
  PageGroupPageMetricRow,
  PageGroupRecord,
  PageGroupRuleRecord,
} from "#server/services/groups/page-group-metrics";
import {
  countPageGroupRuleTreeLeaves,
  filterPagesByRuleNodes,
  isPageGroupRuleField,
  isPageGroupRuleMode,
  toPageGroupRuleNodes,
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
  PageGroupTrendPoint,
} from "~~/shared/types/page-groups";

/**
 * Pure matchers and DTO/summary builders for the page-groups service,
 * relocated UNCHANGED from server/utils/page-groups.ts (Task 4 of the
 * sub-project 4 plan) — split out from page-group-metrics.ts, which holds the
 * repository-backed reads, to keep each file under ~300 lines.
 */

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

function toNumber(value: unknown): number {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function weightedAveragePosition(rows: readonly PageGroupPageMetricRow[]) {
  let total = 0;
  let weightTotal = 0;

  for (const row of rows) {
    const position = toNullableNumber(row.position);
    if (position === null) continue;
    const weight = Math.max(toNumber(row.impressions), 1);
    total += position * weight;
    weightTotal += weight;
  }

  return weightTotal > 0 ? round2(total / weightTotal) : null;
}

function averageChange(rows: readonly PageGroupPageMetricRow[]) {
  const changes = rows
    .map((row) => row.change)
    .filter((change): change is number => typeof change === "number");
  if (changes.length === 0) return null;

  return round2(
    changes.reduce((sum, change) => sum + change, 0) / changes.length,
  );
}

function percentageDelta(current: number, previous: number) {
  if (previous <= 0) return null;

  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function summarizePageGroupMetrics(rows: readonly PageGroupPageMetricRow[]) {
  const clicks = rows.reduce((sum, row) => sum + toNumber(row.clicks), 0);
  const impressions = rows.reduce(
    (sum, row) => sum + toNumber(row.impressions),
    0,
  );

  return {
    clicks,
    impressions,
    ctr: impressions > 0 ? round2((clicks / impressions) * 100) : 0,
    position: weightedAveragePosition(rows),
  };
}

function summarizePageGroupCoverage(rows: readonly PageGroupPageMetricRow[]) {
  const positions = rows
    .map((row) => toNullableNumber(row.position))
    .filter((position): position is number => position !== null);

  return {
    pageCount: rows.length,
    bestPosition: positions.length > 0 ? Math.min(...positions) : null,
    top3Count: positions.filter((position) => position <= 3).length,
    top10Count: positions.filter((position) => position <= 10).length,
  };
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
  const clicks = args.matched.reduce(
    (sum, row) => sum + toNumber(row.clicks),
    0,
  );
  const impressions = args.matched.reduce(
    (sum, row) => sum + toNumber(row.impressions),
    0,
  );

  return {
    id: args.group.cuid,
    name: args.group.name,
    ruleCount: countPageGroupRuleTreeLeaves(
      toPageGroupRuleNodes(args.group.rules),
    ),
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
  comparisonMatched?: readonly PageGroupPageMetricRow[];
  trend?: PageGroupTrendPoint[];
  capped: boolean;
}): PageGroupDetail {
  const summary = buildPageGroupSummary(args);
  const comparisonMatched = args.comparisonMatched ?? [];
  const metrics = summarizePageGroupMetrics(args.matched);
  const comparisonMetrics = summarizePageGroupMetrics(comparisonMatched);
  const coverage = summarizePageGroupCoverage(args.matched);
  const comparisonCoverage = summarizePageGroupCoverage(comparisonMatched);
  const bestPage =
    args.matched.length > 0
      ? (toPageGroupPageRows(args.matched)
          .filter((page) => page.position !== null)
          .sort((a, b) => a.position! - b.position!)[0] ?? null)
      : null;

  return {
    ...summary,
    trend: args.trend ?? [],
    deltas: {
      clicks: percentageDelta(metrics.clicks, comparisonMetrics.clicks),
      impressions: percentageDelta(
        metrics.impressions,
        comparisonMetrics.impressions,
      ),
      ctr: round2(metrics.ctr - comparisonMetrics.ctr),
      position:
        metrics.position !== null && comparisonMetrics.position !== null
          ? Math.round((metrics.position - comparisonMetrics.position) * 10) /
            10
          : 0,
    },
    coverage: {
      pageCount: coverage.pageCount,
      pageCountDelta: coverage.pageCount - comparisonCoverage.pageCount,
      bestPosition: coverage.bestPosition,
      bestPositionDelta:
        coverage.bestPosition !== null &&
        comparisonCoverage.bestPosition !== null
          ? Math.round(
              (coverage.bestPosition - comparisonCoverage.bestPosition) * 10,
            ) / 10
          : 0,
      top3Count: coverage.top3Count,
      top3CountDelta: coverage.top3Count - comparisonCoverage.top3Count,
      top10Count: coverage.top10Count,
      top10CountDelta: coverage.top10Count - comparisonCoverage.top10Count,
    },
    bestPage,
    lastDate: args.trend?.at(-1)?.date ?? null,
  };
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
