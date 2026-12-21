import * as gscDailyPageRepo from "#server/repositories/gsc-daily-page.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import { requireProjectAccess } from "#server/services/projects/access";

export type McpPerformanceFocus = "queries" | "pages" | "cwv" | "mixed";

export type McpPerformanceResult = {
  winners: unknown[];
  losers: unknown[];
  warnings: string[];
};

type PerformanceRow = {
  key: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
};

/**
 * Per-key totals over raw daily rows: clicks/impressions summed, `ctr` and
 * `position` averaged unweighted across the rows that make up the key
 * (position only over rows where it's non-null). This is unchanged from the
 * MCP tool's original inline implementation — including the fact that `ctr`
 * is a plain per-row average rather than impression-weighted, which the
 * performance characterization snapshot deliberately freezes.
 */
function aggregatePerformanceRows<
  T extends {
    clicks: number;
    impressions: number;
    ctr: number;
    position: number | null;
  },
>(rows: T[], keyForRow: (row: T) => string) {
  const byKey = new Map<
    string,
    {
      clicks: number;
      impressions: number;
      ctrTotal: number;
      positionTotal: number;
      positionCount: number;
      count: number;
    }
  >();

  for (const row of rows) {
    const key = keyForRow(row);
    const aggregate = byKey.get(key) ?? {
      clicks: 0,
      impressions: 0,
      ctrTotal: 0,
      positionTotal: 0,
      positionCount: 0,
      count: 0,
    };
    aggregate.clicks += row.clicks;
    aggregate.impressions += row.impressions;
    aggregate.ctrTotal += row.ctr;
    aggregate.count += 1;
    if (row.position !== null) {
      aggregate.positionTotal += row.position;
      aggregate.positionCount += 1;
    }
    byKey.set(key, aggregate);
  }

  return [...byKey.entries()].map(([key, aggregate]) => ({
    key,
    clicks: aggregate.clicks,
    impressions: aggregate.impressions,
    ctr: aggregate.count > 0 ? aggregate.ctrTotal / aggregate.count : 0,
    position:
      aggregate.positionCount > 0
        ? aggregate.positionTotal / aggregate.positionCount
        : null,
  }));
}

function topWinners(rows: PerformanceRow[], type: "query" | "page") {
  return [...rows]
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
    .slice(0, 10)
    .map((row) => ({
      type,
      value: row.key,
      clicks: row.clicks,
      impressions: row.impressions,
      ctr: row.ctr,
      position: row.position,
    }));
}

function topLosers(rows: PerformanceRow[], type: "query" | "page") {
  return [...rows]
    .filter((row) => row.impressions > 0)
    .sort((a, b) => {
      const positionA = a.position ?? 0;
      const positionB = b.position ?? 0;
      return positionB - positionA || b.impressions - a.impressions;
    })
    .slice(0, 10)
    .map((row) => ({
      type,
      value: row.key,
      clicks: row.clicks,
      impressions: row.impressions,
      ctr: row.ctr,
      position: row.position,
    }));
}

/**
 * Domain-level winners/losers analysis backing the MCP
 * `rankheld_analyze_performance` tool, ready for the tool adapter
 * (server/utils/mcp/tools/handlers.ts) to shape into the tool's wire
 * response. Moved from that adapter's inline `performanceRepository` with
 * database calls routed through repositories; the aggregation logic itself
 * is unchanged — including its known quirks (unweighted `ctr` average,
 * `topLosers` filtering out zero-impression rows that `topWinners` still
 * includes), which the MCP performance characterization snapshot deliberately
 * freezes.
 *
 * Throws `ServiceError(404)` (via `requireProjectAccess`) when the project
 * does not exist or is not owned by this user.
 */
export async function analyzeProjectPerformanceForMcp(
  userId: string,
  projectCuid: string,
  input: { from: string; to: string; focus: McpPerformanceFocus },
): Promise<McpPerformanceResult> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );

  const propertyRows = await gscPropertyRepo.findByProjectIds([project.id]);
  const propertyIds = propertyRows.map((row) => row.id);
  if (propertyIds.length === 0) {
    return {
      winners: [],
      losers: [],
      warnings: ["No GSC properties are linked to this project."],
    };
  }

  const warnings: string[] = [];
  const winners: unknown[] = [];
  const losers: unknown[] = [];

  if (input.focus === "queries" || input.focus === "mixed") {
    const rows = await gscDailyQueryRepo.listByDateRange(
      propertyIds,
      input.from,
      input.to,
    );
    const aggregates = aggregatePerformanceRows(rows, (row) => row.query);
    winners.push(...topWinners(aggregates, "query"));
    losers.push(...topLosers(aggregates, "query"));
  }

  if (input.focus === "pages" || input.focus === "mixed") {
    const rows = await gscDailyPageRepo.listByDateRange(
      propertyIds,
      input.from,
      input.to,
    );
    const aggregates = aggregatePerformanceRows(rows, (row) => row.pageUrl);
    winners.push(...topWinners(aggregates, "page"));
    losers.push(...topLosers(aggregates, "page"));
  }

  if (input.focus === "cwv") {
    warnings.push("CWV MCP analysis is not available in this tool yet.");
  }
  if (winners.length === 0 && losers.length === 0 && warnings.length === 0) {
    warnings.push("No GSC rows matched the requested date range.");
  }

  return { winners, losers, warnings };
}
