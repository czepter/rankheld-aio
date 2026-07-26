import { z } from "zod";
import type { ToolDef } from "#server/utils/mcp/sdk/tool-wrapper";
import { createRankheldMcpToolHandlers } from "#server/utils/mcp/tools/handlers";
import { requireUserScope, userAuthFromCtx } from "../scope-guard";

const handlers = createRankheldMcpToolHandlers();

const listProjectsInput = z.object({
  limit: z.number().int().min(1).max(100).optional(),
  cursor: z.string().optional(),
});

export const rankheldListProjectsDef: ToolDef<
  z.infer<typeof listProjectsInput>
> = {
  name: "rankheld_list_projects",
  description: "List Rankheld projects visible to the authenticated user.",
  inputSchema: listProjectsInput,
  outputSchema: z.looseObject({}),
  destructive: false,
  annotations: { readOnlyHint: true },
  run: async ({ input, ctx }) => {
    requireUserScope(ctx, "rankheld:project:read");
    return handlers.rankheld_list_projects({
      input,
      auth: userAuthFromCtx(ctx),
    });
  },
};

const getProjectContextInput = z.object({ project_cuid: z.string().min(1) });

export const rankheldGetProjectContextDef: ToolDef<
  z.infer<typeof getProjectContextInput>
> = {
  name: "rankheld_get_project_context",
  description: "Return compact project metadata and available metric context.",
  inputSchema: getProjectContextInput,
  outputSchema: z.looseObject({}),
  destructive: false,
  annotations: { readOnlyHint: true },
  run: async ({ input, ctx }) => {
    requireUserScope(ctx, "rankheld:project:read");
    return handlers.rankheld_get_project_context({
      input,
      auth: userAuthFromCtx(ctx),
    });
  },
};
