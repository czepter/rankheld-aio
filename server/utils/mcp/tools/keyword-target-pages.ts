import type { McpRequestAuth } from "../auth";

type SetKeywordTargetPageInput = {
  project_cuid: string;
  keyword_query?: string;
  keyword_query_cuid?: string;
  target_page_cuid: string;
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

export async function rankheldSetKeywordTargetPage(
  input: SetKeywordTargetPageInput,
  auth: McpRequestAuth,
  repository: McpKeywordTargetPageRepository,
) {
  if (!input.project_cuid) {
    throw toolError(400, "project_cuid is required");
  }
  if (!input.target_page_cuid) {
    throw toolError(400, "target_page_cuid is required");
  }

  const keywordQueryCuidOrText = input.keyword_query ?? input.keyword_query_cuid;
  if (!keywordQueryCuidOrText) {
    throw toolError(400, "keyword_query or keyword_query_cuid is required");
  }

  return repository.setKeywordTargetPageForUser({
    userId: auth.userId,
    projectCuid: input.project_cuid,
    keywordQueryCuidOrText,
    targetPageCuid: input.target_page_cuid,
  });
}
