import { z } from "zod";
import { repairGotoRankingsByProviderId } from "#server/services/serp/reprocess";
import type { ToolDef } from "#server/utils/mcp/sdk/tool-wrapper";

const repairInput = z.object({
  taskIds: z.array(z.string().min(1)).min(1).max(50),
  confirmToken: z.string().optional(),
});

export const adminRepairGotoRankingsDef: ToolDef<z.infer<typeof repairInput>> =
  {
    name: "admin_repair_goto_rankings",
    description:
      "Repair serp_rankings rows that were stored with unresolved Google goto links (organic url = google.com/goto, domain = google.com), by provider task ID. Re-fetches each task (DataForSEO keeps results ~30 days), resolves the links and rewrites ONLY the derived columns (items, topDomain, features, ...) plus the stored raw copy. Does not touch fetchedAt, providerTaskId, measurements, last_measured_at or the task log, and schedules no retries. Skips (writes nothing) when the task is foreign (no Rankheld-form tag and no serp_task_log row, reason foreign-task), the task has no goto links, links stay unresolved, the row is missing, or a later crawl owns the row (superseded). Max 50 ids, processed sequentially; recommend ≤10 per call. Destructive: requires a confirmToken.",
    inputSchema: repairInput,
    outputSchema: z.object({
      results: z.array(
        z.object({
          taskId: z.string(),
          ok: z.boolean(),
          serpKeywordId: z.number().optional(),
          date: z.string().optional(),
          reason: z.string().optional(),
          error: z.string().optional(),
          rawUpdated: z.boolean().optional(),
        }),
      ),
    }),
    destructive: true,
    annotations: { destructiveHint: true },
    async run({ input }) {
      const results = await repairGotoRankingsByProviderId(input.taskIds);
      return { results };
    },
  };
