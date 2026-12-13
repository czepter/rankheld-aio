import type {
  McpAddSerpKeywordsInput,
  McpAddSerpKeywordsResult,
} from "#server/services/serp/mcp-keywords";
import type { CreateTrackedKeywordsResult } from "#server/services/serp/keyword-units";

import type { McpRequestAuth } from "../auth";

type AddSerpKeywordsToolInput = {
  project_cuid: string;
  keywords: string[];
  location_code?: number;
  language_code?: string;
  device?: McpAddSerpKeywordsInput["device"];
  fetch_frequency?: McpAddSerpKeywordsInput["fetchFrequency"];
  max_cost_usd?: number;
};

export type McpSerpKeywordRepository = {
  addSerpKeywordsForUser(
    input: McpAddSerpKeywordsInput,
  ): Promise<McpAddSerpKeywordsResult>;
  afterTrackedKeywordsAdded(
    projectId: number,
    result: CreateTrackedKeywordsResult,
  ): Promise<void>;
};

export async function rankheldAddSerpKeywords(
  input: AddSerpKeywordsToolInput,
  auth: McpRequestAuth,
  repository: McpSerpKeywordRepository,
) {
  const outcome = await repository.addSerpKeywordsForUser({
    userId: auth.userId,
    projectCuid: input.project_cuid,
    keywords: input.keywords,
    locationCode: input.location_code,
    languageCode: input.language_code,
    device: input.device,
    fetchFrequency: input.fetch_frequency,
    maxCostUsd: input.max_cost_usd,
  });
  if (outcome.status !== "added") return outcome;

  await repository.afterTrackedKeywordsAdded(outcome.projectId, outcome.result);

  // Internal numeric ids stay on this side.
  return {
    status: outcome.status,
    created: outcome.result.created,
    skipped: outcome.result.skipped,
    ...outcome.unit,
  };
}
