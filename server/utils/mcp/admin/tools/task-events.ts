import { z } from "zod";

import { queryTaskEvents } from "#server/services/admin/mcp-task-events";
import type { ToolDef } from "#server/utils/mcp/sdk/tool-wrapper";

const input = z.object({
  taskName: z.string().optional(),
  eventType: z.string().optional(),
  status: z.string().optional(),
  source: z.string().optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(50),
});

export const adminQueryTaskEventsDef: ToolDef<z.infer<typeof input>> = {
  name: "admin_query_task_events",
  description:
    "Query recent worker task events (job runs) with filters (taskName, eventType, status, source), newest first, paginated.",
  inputSchema: input,
  outputSchema: z.object({ events: z.array(z.any()) }),
  destructive: false,
  annotations: { readOnlyHint: true },
  async run({ input }) {
    const events = await queryTaskEvents(
      {
        taskName: input.taskName,
        eventType: input.eventType,
        status: input.status,
        source: input.source,
      },
      input.page,
      input.pageSize,
    );
    return { events };
  },
};
