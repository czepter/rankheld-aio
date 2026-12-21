import { z } from "zod";
import type { UserToolDef } from "#server/utils/mcp/sdk/tool-wrapper";
import { checkKeywordTargetChange } from "#server/services/performance/keyword-target-change";
import { createRankheldMcpToolHandlers } from "#server/utils/mcp/tools/handlers";
import { keywordTargetChange } from "#server/utils/mcp/tools/keyword-target-pages";
import { userAuthFromCtx } from "../scope-guard";

const handlers = createRankheldMcpToolHandlers();

const setProjectContextInput = z.object({
  project_cuid: z.string().min(1),
  context_key: z.string().min(1),
  content: z.string(),
  content_type: z.string().optional(),
  // `wrapTool` (server/utils/mcp/sdk/tool-wrapper.ts) re-parses raw input
  // through this schema before checking for a confirmToken; z.object strips
  // unknown keys, so confirmToken must be declared here or the destructive
  // dry-run/confirm flow never sees it (matches admin/tools/queues.ts).
  confirmToken: z.string().optional(),
});

export const rankheldSetProjectContextDef: UserToolDef<
  z.infer<typeof setProjectContextInput>
> = {
  name: "rankheld_set_project_context",
  description: "Persist project-specific agent context.",
  inputSchema: setProjectContextInput,
  outputSchema: z.looseObject({}),
  destructive: true,
  annotations: { destructiveHint: true, idempotentHint: true },
  scope: "rankheld:context:write",
  access: { capability: "project.write", project: { param: "project_cuid" } },
  run: async ({ input, ctx }) => {
    const { confirmToken: _confirmToken, ...handlerInput } = input;
    return handlers.rankheld_set_project_context({
      input: handlerInput,
      auth: userAuthFromCtx(ctx),
    });
  },
};

const setKeywordTargetPageInput = z.object({
  project_cuid: z.string().min(1),
  target_page_url: z.string().min(1).max(2000).optional(),
  target_page_cuid: z.string().min(1).max(2000).optional(),
  keyword_query: z.string().optional(),
  keyword_query_cuid: z.string().optional(),
  tracked_keyword_cuid: z.string().optional(),
  confirmToken: z.string().optional(),
});

export const rankheldSetKeywordTargetPageDef: UserToolDef<
  z.infer<typeof setKeywordTargetPageInput>
> = {
  name: "rankheld_set_keyword_target_page",
  description:
    "Set the target page of a keyword. Name the keyword either as a Search Console query (keyword_query or keyword_query_cuid) or as a tracked SERP keyword (tracked_keyword_cuid, from rankheld_list_serp_keywords). Name the page with target_page_url (full address) or target_page_cuid. An address the project does not know yet is added if it is on the project's domain and answers without a redirect or error.",
  inputSchema: setKeywordTargetPageInput,
  outputSchema: z.looseObject({}),
  destructive: true,
  annotations: { destructiveHint: true, idempotentHint: true },
  scope: "rankheld:keyword:write",
  access: {
    capability: "project.write",
    project: { param: "project_cuid" },
    children: [
      { param: "keyword_query_cuid", kind: "keyword_query" },
      { param: "keyword_query", kind: "keyword_query" },
      { param: "tracked_keyword_cuid", kind: "tracked_keyword" },
      { param: "target_page_cuid", kind: "page" },
    ],
  },
  dryRun: async ({ input, ctx }) => {
    const { page } = await checkKeywordTargetChange(
      keywordTargetChange(input, userAuthFromCtx(ctx)),
    );
    return { targetPage: { url: page.url, addsPage: !page.known } };
  },
  run: async ({ input, ctx }) => {
    const { confirmToken: _confirmToken, ...handlerInput } = input;
    return handlers.rankheld_set_keyword_target_page({
      input: handlerInput,
      auth: userAuthFromCtx(ctx),
    });
  },
};
