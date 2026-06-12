import type { McpRequestAuth } from "../auth";

const MAX_RANGE_DAYS = 90;

type AnalyzePerformanceInput = {
  project_cuid: string;
  date_range: { from: string; to: string };
  focus?: "queries" | "pages" | "cwv" | "mixed";
};

export type McpPerformanceRepository = {
  analyzePerformanceForUser(input: {
    userId: string;
    projectCuid: string;
    from: string;
    to: string;
    focus: "queries" | "pages" | "cwv" | "mixed";
  }): Promise<{
    winners: unknown[];
    losers: unknown[];
    warnings: string[];
  }>;
};

function toIsoDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

function parseIsoDate(value: string) {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || toIsoDate(date) !== value) {
    throw Object.assign(new Error("Invalid date range"), { statusCode: 400 });
  }
  return date;
}

export function clampDateRange(from: string, to: string) {
  const fromDate = parseIsoDate(from);
  const toDate = parseIsoDate(to);
  if (fromDate > toDate) {
    throw Object.assign(new Error("Invalid date range"), { statusCode: 400 });
  }

  const minFrom = new Date(toDate);
  minFrom.setUTCDate(minFrom.getUTCDate() - (MAX_RANGE_DAYS - 1));
  if (fromDate < minFrom) {
    return { from: toIsoDate(minFrom), to, capped: true };
  }

  return { from, to, capped: false };
}

export async function rankheldAnalyzePerformance(
  input: AnalyzePerformanceInput,
  auth: McpRequestAuth,
  repository: McpPerformanceRepository,
) {
  const dateRange = clampDateRange(input.date_range.from, input.date_range.to);
  const focus = input.focus ?? "mixed";
  const result = await repository.analyzePerformanceForUser({
    userId: auth.userId,
    projectCuid: input.project_cuid,
    from: dateRange.from,
    to: dateRange.to,
    focus,
  });

  return {
    dateRange,
    focus,
    winners: result.winners,
    losers: result.losers,
    warnings: result.warnings,
  };
}
