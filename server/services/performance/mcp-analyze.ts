import * as gscDailyPageRepo from "#server/repositories/gsc-daily-page.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import { requireProjectAccess } from "#server/services/projects/access";

export type McpPerformanceFocus = "queries" | "pages" | "cwv" | "mixed";

export type McpPerformanceItem = {
  type: "query" | "page";
  value: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
};

export type McpPerformanceResult = {
  winners: McpPerformanceItem[];
  losers: McpPerformanceItem[];
  warnings: string[];
};

const TOP_LIMIT = 10;

function toPerformanceItem(
  type: "query" | "page",
  value: string,
  row: {
    clicks: number;
    impressions: number;
    ctr: number;
    position: number | null;
  },
): McpPerformanceItem {
  return {
    type,
    value,
    clicks: row.clicks,
    impressions: row.impressions,
    ctr: row.ctr,
    position: row.position,
  };
}

/**
 * Domain-level winners/losers analysis backing the MCP
 * `rankheld_analyze_performance` tool, ready for the tool adapter
 * (server/utils/mcp/tools/handlers.ts) to shape into the tool's wire
 * response.
 *
 * Delegates per-query / per-page aggregation and top-10 winner/loser ranking
 * to SQL (`topWinnersAndLosersByDateRange`) so each hypertable scan returns at
 * most 20 rows instead of dumping every raw daily row into Node. For
 * `focus === "mixed"`, both bounded hypertable queries run concurrently via
 * `Promise.all` (concurrency = 2, within the TimescaleDB `<= 2` cap).
 *
 * Preserves the exact aggregation semantics (unweighted `ctr` average,
 * `losers` filtering `impressions > 0` while `winners` still includes
 * zero-impression rows) and output shape.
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
  const winners: McpPerformanceItem[] = [];
  const losers: McpPerformanceItem[] = [];

  const includeQueries = input.focus === "queries" || input.focus === "mixed";
  const includePages = input.focus === "pages" || input.focus === "mixed";

  const [queryResult, pageResult] = await Promise.all([
    includeQueries
      ? gscDailyQueryRepo.topWinnersAndLosersByDateRange(
          propertyIds,
          input.from,
          input.to,
          TOP_LIMIT,
        )
      : Promise.resolve(null),
    includePages
      ? gscDailyPageRepo.topWinnersAndLosersByDateRange(
          propertyIds,
          input.from,
          input.to,
          TOP_LIMIT,
        )
      : Promise.resolve(null),
  ]);

  if (queryResult) {
    winners.push(
      ...queryResult.winners.map((row) =>
        toPerformanceItem("query", row.query, row),
      ),
    );
    losers.push(
      ...queryResult.losers.map((row) =>
        toPerformanceItem("query", row.query, row),
      ),
    );
  }

  if (pageResult) {
    winners.push(
      ...pageResult.winners.map((row) =>
        toPerformanceItem("page", row.pageUrl, row),
      ),
    );
    losers.push(
      ...pageResult.losers.map((row) =>
        toPerformanceItem("page", row.pageUrl, row),
      ),
    );
  }

  if (input.focus === "cwv") {
    warnings.push("CWV MCP analysis is not available in this tool yet.");
  }
  if (winners.length === 0 && losers.length === 0 && warnings.length === 0) {
    warnings.push("No GSC rows matched the requested date range.");
  }

  return { winners, losers, warnings };
}
