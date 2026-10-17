import { z } from "zod";

import { queryTaskEvents } from "#server/services/admin/mcp-task-events";
import { SERP_MEASUREMENT_ERROR_CODES } from "~~/shared/utils/serp-measurement";
import type { ToolDef } from "#server/utils/mcp/sdk/tool-wrapper";

const input = z.object({
  taskName: z.string().optional(),
  eventType: z.string().optional(),
  status: z.string().optional(),
  source: z.string().optional(),
  // Not `status`: that one is the job outcome (success/failure). These two
  // read the SERP measurement diagnostics carried on `serp-fetch` events.
  measurementStatus: z.enum(["ok", "partial", "failed", "empty"]).optional(),
  errorCode: z.enum(SERP_MEASUREMENT_ERROR_CODES).optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(50),
});

export const adminQueryTaskEventsDef: ToolDef<z.infer<typeof input>> = {
  name: "admin_query_task_events",
  description:
    "Query recent worker task events (job runs) with filters (taskName, eventType, status, source), newest first, paginated. `status` is the job outcome; for SERP measurements (taskName serp-fetch) `measurementStatus` (ok | partial | failed | empty) and `errorCode` (timeout | rate_limited | captcha_or_blocked | provider_error | empty_response | parse_error | unknown) filter on the measurement diagnostics in the event summary.",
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
        measurementStatus: input.measurementStatus,
        errorCode: input.errorCode,
      },
      input.page,
      input.pageSize,
    );
    return { events };
  },
};
