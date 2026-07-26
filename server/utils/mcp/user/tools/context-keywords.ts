import { z } from "zod";
import type { ToolDef } from "#server/utils/mcp/sdk/tool-wrapper";
import { createRankheldMcpToolHandlers } from "#server/utils/mcp/tools/handlers";
import { requireUserScope, userAuthFromCtx } from "../scope-guard";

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

export const rankheldSetProjectContextDef: ToolDef<
  z.infer<typeof setProjectContextInput>
> = {
  name: "rankheld_set_project_context",
  description: "Persist project-specific agent context.",
  inputSchema: setProjectContextInput,
  outputSchema: z.looseObject({}),
  destructive: true,
  annotations: { destructiveHint: true, idempotentHint: true },
  run: async ({ input, ctx }) => {
    requireUserScope(ctx, "rankheld:context:write");
    const { confirmToken: _confirmToken, ...handlerInput } = input;
    return handlers.rankheld_set_project_context({
      input: handlerInput,
      auth: userAuthFromCtx(ctx),
    });
  },
};

const setKeywordTargetPageInput = z.object({
  project_cuid: z.string().min(1),
  target_page_cuid: z.string().min(1),
  keyword_query: z.string().optional(),
  keyword_query_cuid: z.string().optional(),
  confirmToken: z.string().optional(),
});

export const rankheldSetKeywordTargetPageDef: ToolDef<
  z.infer<typeof setKeywordTargetPageInput>
> = {
  name: "rankheld_set_keyword_target_page",
  description: "Set the target page mapping for a project keyword query.",
  inputSchema: setKeywordTargetPageInput,
  outputSchema: z.looseObject({}),
  destructive: true,
  annotations: { destructiveHint: true, idempotentHint: true },
  run: async ({ input, ctx }) => {
    requireUserScope(ctx, "rankheld:keyword:write");
    const { confirmToken: _confirmToken, ...handlerInput } = input;
    return handlers.rankheld_set_keyword_target_page({
      input: handlerInput,
      auth: userAuthFromCtx(ctx),
    });
  },
};
