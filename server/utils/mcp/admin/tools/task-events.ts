import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "#server/db";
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
    const filters = [
      input.taskName ? eq(schema.workerTaskEvents.taskName, input.taskName) : undefined,
      input.eventType ? eq(schema.workerTaskEvents.eventType, input.eventType) : undefined,
      input.status ? eq(schema.workerTaskEvents.status, input.status) : undefined,
      input.source ? eq(schema.workerTaskEvents.source, input.source) : undefined,
    ].filter(Boolean);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- drizzle's and(...) spread-arg typing friction (prior review); filters is SQL-condition[]
    const whereClause = filters.length ? and(...(filters as any)) : undefined;
    const events = await db
      .select()
      .from(schema.workerTaskEvents)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- drizzle's .where() typing friction (prior review)
      .where(whereClause as any)
      .orderBy(desc(schema.workerTaskEvents.createdAt))
      .limit(input.pageSize)
      .offset((input.page - 1) * input.pageSize);
    return { events };
  },
};
