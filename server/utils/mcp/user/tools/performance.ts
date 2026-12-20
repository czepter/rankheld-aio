import { z } from "zod";
import type { UserToolDef } from "#server/utils/mcp/sdk/tool-wrapper";
import { createRankheldMcpToolHandlers } from "#server/utils/mcp/tools/handlers";
import { userAuthFromCtx } from "../scope-guard";

const handlers = createRankheldMcpToolHandlers();

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");

// NOTE: `rankheldAnalyzePerformance` (server/utils/mcp/tools/performance.ts)
// destructures `input.date_range.{from,to}`, not flat `from`/`to` as the v1
// plan doc assumed — matched to the handler's actual `AnalyzePerformanceInput`.
const analyzePerformanceInput = z.object({
  project_cuid: z.string().min(1),
  date_range: z.object({ from: isoDate, to: isoDate }),
  focus: z.enum(["queries", "pages", "cwv", "mixed"]).optional(),
});

export const rankheldAnalyzePerformanceDef: UserToolDef<
  z.infer<typeof analyzePerformanceInput>
> = {
  name: "rankheld_analyze_performance",
  description: "Analyze project GSC/CWV/page performance for a date range.",
  inputSchema: analyzePerformanceInput,
  outputSchema: z.looseObject({}),
  destructive: false,
  annotations: { readOnlyHint: true },
  scope: "rankheld:analysis:read",
  access: { capability: "project.read", project: { param: "project_cuid" } },
  run: async ({ input, ctx }) => {
    await ctx.sendProgress?.({ progress: 0, total: 1, message: "Analyzing…" });
    const result = await handlers.rankheld_analyze_performance({
      input,
      auth: userAuthFromCtx(ctx),
    });
    await ctx.sendProgress?.({ progress: 1, total: 1, message: "Done" });
    return result;
  },
};

const listSyncEventsInput = z.object({
  project_cuid: z.string().min(1),
  limit: z.number().int().min(1).max(100).optional(),
  cursor: z.string().optional(),
});

export const rankheldListSyncEventsDef: UserToolDef<
  z.infer<typeof listSyncEventsInput>
> = {
  name: "rankheld_list_sync_events",
  description: "List recent sync and worker events for a project.",
  inputSchema: listSyncEventsInput,
  outputSchema: z.looseObject({}),
  destructive: false,
  annotations: { readOnlyHint: true },
  scope: "rankheld:analysis:read",
  access: { capability: "project.read", project: { param: "project_cuid" } },
  run: async ({ input, ctx }) => {
    return handlers.rankheld_list_sync_events({
      input,
      auth: userAuthFromCtx(ctx),
    });
  },
};
