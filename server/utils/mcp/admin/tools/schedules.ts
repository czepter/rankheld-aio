import { z } from "zod";
import {
  listWorkerTaskSchedulesWithLastRuns,
  triggerWorkerTaskSchedule,
  workerTaskScheduleDefinitions,
} from "#server/services/scheduling/worker-task-schedules";
import type { ToolDef } from "#server/utils/mcp/sdk/tool-wrapper";

const scheduleIds = workerTaskScheduleDefinitions.map((s) => s.id) as [
  string,
  ...string[],
];

export const adminListSchedulesDef: ToolDef<Record<string, never>> = {
  name: "admin_list_schedules",
  description:
    "List all worker-task cron schedules with their cron expression, next run, and last-run status/error.",
  inputSchema: z.object({}),
  outputSchema: z.object({ schedules: z.array(z.any()) }),
  destructive: false,
  annotations: { readOnlyHint: true },
  async run() {
    return { schedules: await listWorkerTaskSchedulesWithLastRuns() };
  },
};

const triggerInput = z.object({
  scheduleId: z.enum(scheduleIds),
  confirmToken: z.string().optional(),
});

export const adminTriggerScheduleDef: ToolDef<z.infer<typeof triggerInput>> = {
  name: "admin_trigger_schedule",
  description:
    "Manually trigger (enqueue) a worker-task schedule now. Destructive: requires a confirmToken.",
  inputSchema: triggerInput,
  outputSchema: z.object({
    scheduleId: z.string(),
    queued: z.number(),
    skipped: z.number(),
  }),
  destructive: true,
  annotations: { destructiveHint: true },
  async run({ input }) {
    const result = await triggerWorkerTaskSchedule(input.scheduleId);
    return { ...result, scheduleId: input.scheduleId };
  },
};
