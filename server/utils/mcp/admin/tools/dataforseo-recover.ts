import { z } from "zod";
import { recoverSerpTasksByProviderId } from "#server/services/serp/import";
import type { ToolDef } from "#server/utils/mcp/sdk/tool-wrapper";

const recoverInput = z.object({
  taskIds: z.array(z.string().min(1)).min(1).max(50),
  confirmToken: z.string().optional(),
});

export const adminRecoverSerpTasksDef: ToolDef<z.infer<typeof recoverInput>> = {
  name: "admin_recover_serp_tasks",
  description:
    "Recover specific DataForSEO SERP tasks by provider task ID — for tasks already lost to both the reconcile sweeps (dropped from tasks_ready, no serp_task_log row). A task without a serp_task_log row is accepted only if its tag has Rankheld form; otherwise it returns foreign-task and nothing is imported. Max 50 ids per call. Processes ids sequentially (one task_get call each) — for large batches this can take a while; recommend ≤10 ids per call to avoid client timeouts, even though up to 50 is accepted. Destructive: requires a confirmToken.",
  inputSchema: recoverInput,
  outputSchema: z.object({
    results: z.array(
      z.object({
        taskId: z.string(),
        ok: z.boolean(),
        serpKeywordId: z.number().optional(),
        error: z.string().optional(),
      }),
    ),
  }),
  destructive: true,
  annotations: { destructiveHint: true },
  async run({ input }) {
    const results = await recoverSerpTasksByProviderId(input.taskIds);
    return { results };
  },
};
