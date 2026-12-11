import type { McpRequestAuth } from "../auth";
import type { listPaaQuestionsForMcp } from "#server/services/serp/paa-questions";
import { clampDateRange } from "./performance";

const DEFAULT_RANGE_DAYS = 90;
const DEFAULT_LIMIT = 100;

type PaaQuestionsInput = {
  project_cuid: string;
  tracked_keyword_cuid?: string;
  date_range?: { from: string; to: string };
  limit?: number;
};

export type McpPaaRepository = {
  listPaaQuestionsForUser: typeof listPaaQuestionsForMcp;
};

function defaultRange(now: Date) {
  const from = new Date(now);
  from.setUTCDate(from.getUTCDate() - (DEFAULT_RANGE_DAYS - 1));
  return {
    from: from.toISOString().slice(0, 10),
    to: now.toISOString().slice(0, 10),
  };
}

export async function rankheldListPaaQuestions(
  input: PaaQuestionsInput,
  auth: McpRequestAuth,
  repository: McpPaaRepository,
) {
  const requested = input.date_range ?? defaultRange(new Date());
  const dateRange = clampDateRange(requested.from, requested.to);
  const result = await repository.listPaaQuestionsForUser({
    userId: auth.userId,
    projectCuid: input.project_cuid,
    trackedKeywordCuid: input.tracked_keyword_cuid,
    from: dateRange.from,
    to: dateRange.to,
    limit: input.limit ?? DEFAULT_LIMIT,
  });

  return { dateRange, ...result };
}
