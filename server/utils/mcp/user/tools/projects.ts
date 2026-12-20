import { z } from "zod";
import type { UserToolDef } from "#server/utils/mcp/sdk/tool-wrapper";
import { createRankheldMcpToolHandlers } from "#server/utils/mcp/tools/handlers";
import { userAuthFromCtx } from "../scope-guard";

const handlers = createRankheldMcpToolHandlers();

const listProjectsInput = z.object({
  limit: z.number().int().min(1).max(100).optional(),
  cursor: z.string().optional(),
});

export const rankheldListProjectsDef: UserToolDef<
  z.infer<typeof listProjectsInput>
> = {
  name: "rankheld_list_projects",
  description:
    "List Rankheld projects visible to the authenticated user, each with the user's role in it (owner, editor or viewer).",
  inputSchema: listProjectsInput,
  outputSchema: z.looseObject({}),
  destructive: false,
  annotations: { readOnlyHint: true },
  scope: "rankheld:project:read",
  access: { project: "none" },
  run: async ({ input, ctx }) => {
    return handlers.rankheld_list_projects({
      input,
      auth: userAuthFromCtx(ctx),
    });
  },
};

const getProjectContextInput = z.object({ project_cuid: z.string().min(1) });

export const rankheldGetProjectContextDef: UserToolDef<
  z.infer<typeof getProjectContextInput>
> = {
  name: "rankheld_get_project_context",
  description: "Return compact project metadata and available metric context.",
  inputSchema: getProjectContextInput,
  outputSchema: z.looseObject({}),
  destructive: false,
  annotations: { readOnlyHint: true },
  scope: "rankheld:project:read",
  access: { capability: "project.read", project: { param: "project_cuid" } },
  run: async ({ input, ctx }) => {
    return handlers.rankheld_get_project_context({
      input,
      auth: userAuthFromCtx(ctx),
    });
  },
};
