import {
  refuseTargetPage,
  type KeywordTargetChange,
} from "#server/services/performance/keyword-target-change";
import type { McpRequestAuth } from "../auth";

type SetKeywordTargetPageInput = {
  project_cuid: unknown;
  keyword_query?: unknown;
  keyword_query_cuid?: unknown;
  tracked_keyword_cuid?: unknown;
  target_page_cuid?: unknown;
  target_page_url?: unknown;
};

export type McpKeywordTargetPageRepository = {
  setKeywordTargetPageForUser(input: KeywordTargetChange): Promise<unknown>;
};

function toolError(statusCode: number, message: string) {
  const error = new Error(message) as Error & { statusCode: number };
  error.statusCode = statusCode;
  return error;
}

function stringInput(value: unknown, name: string) {
  if (typeof value !== "string") {
    throw toolError(400, `${name} must be a non-empty string`);
  }

  const trimmed = value.trim();
  if (!trimmed) {
    throw toolError(400, `${name} must be a non-empty string`);
  }

  return trimmed;
}

function optionalStringInput(value: unknown, name: string) {
  return value === undefined ? undefined : stringInput(value, name);
}

export function keywordTargetChange(
  input: SetKeywordTargetPageInput,
  auth: McpRequestAuth,
): KeywordTargetChange {
  const projectCuid = stringInput(input.project_cuid, "project_cuid");
  const targetPageCuid = optionalStringInput(
    input.target_page_cuid,
    "target_page_cuid",
  );
  const targetPageUrl = optionalStringInput(
    input.target_page_url,
    "target_page_url",
  );
  const keywordQuery = optionalStringInput(
    input.keyword_query,
    "keyword_query",
  );
  const keywordQueryCuid = optionalStringInput(
    input.keyword_query_cuid,
    "keyword_query_cuid",
  );
  const trackedKeywordCuid = optionalStringInput(
    input.tracked_keyword_cuid,
    "tracked_keyword_cuid",
  );
  const keywordQueryCuidOrText = keywordQueryCuid ?? keywordQuery;
  if (!keywordQueryCuidOrText === !trackedKeywordCuid) {
    throw refuseTargetPage("keyword_input");
  }
  if (!targetPageCuid === !targetPageUrl) throw refuseTargetPage("page_input");

  return {
    userId: auth.userId,
    projectCuid,
    keywordQueryCuidOrText,
    trackedKeywordCuid,
    targetPageCuid,
    targetPageUrl,
  };
}

export async function rankheldSetKeywordTargetPage(
  input: SetKeywordTargetPageInput,
  auth: McpRequestAuth,
  repository: McpKeywordTargetPageRepository,
) {
  return repository.setKeywordTargetPageForUser(
    keywordTargetChange(input, auth),
  );
}
