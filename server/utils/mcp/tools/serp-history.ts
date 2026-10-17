import type { McpRequestAuth } from "../auth";
import type { McpSerpKeywordHistoryResult } from "#server/services/serp/mcp-history";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";
import { clampDateRange } from "./performance";

type SerpKeywordHistoryInput = {
  project_cuid: string;
  tracked_keyword_cuid?: string;
  keyword?: string;
  device?: SerpKeywordDevice;
  date_range: { from: string; to: string };
};

export type McpSerpHistoryRepository = {
  getSerpKeywordHistoryForUser(input: {
    userId: string;
    projectCuid: string;
    trackedKeywordCuid?: string;
    keyword?: string;
    device?: SerpKeywordDevice;
    from: string;
    to: string;
  }): Promise<McpSerpKeywordHistoryResult>;
};

export async function rankheldGetSerpKeywordHistory(
  input: SerpKeywordHistoryInput,
  auth: McpRequestAuth,
  repository: McpSerpHistoryRepository,
) {
  const dateRange = clampDateRange(input.date_range.from, input.date_range.to);
  const result = await repository.getSerpKeywordHistoryForUser({
    userId: auth.userId,
    projectCuid: input.project_cuid,
    trackedKeywordCuid: input.tracked_keyword_cuid,
    keyword: input.keyword,
    device: input.device,
    from: dateRange.from,
    to: dateRange.to,
  });

  return { dateRange, ...result };
}
