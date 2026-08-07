import type { McpRequestAuth } from "../auth";

type SetKeywordTargetPageInput = {
  project_cuid: unknown;
  keyword_query?: unknown;
  keyword_query_cuid?: unknown;
  target_page_cuid: unknown;
};

export type McpKeywordTargetPageRepository = {
  setKeywordTargetPageForUser(input: {
    userId: string;
    projectCuid: string;
    keywordQueryCuidOrText: string;
    targetPageCuid: string;
  }): Promise<unknown>;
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

export async function rankheldSetKeywordTargetPage(
  input: SetKeywordTargetPageInput,
  auth: McpRequestAuth,
  repository: McpKeywordTargetPageRepository,
) {
  const projectCuid = stringInput(input.project_cuid, "project_cuid");
  const targetPageCuid = stringInput(
    input.target_page_cuid,
    "target_page_cuid",
  );
  const keywordQuery = optionalStringInput(
    input.keyword_query,
    "keyword_query",
  );
  const keywordQueryCuid = optionalStringInput(
    input.keyword_query_cuid,
    "keyword_query_cuid",
  );
  const keywordQueryCuidOrText = keywordQueryCuid ?? keywordQuery;
  if (!keywordQueryCuidOrText) {
    throw toolError(400, "keyword_query or keyword_query_cuid is required");
  }

  return repository.setKeywordTargetPageForUser({
    userId: auth.userId,
    projectCuid,
    keywordQueryCuidOrText,
    targetPageCuid,
  });
}
