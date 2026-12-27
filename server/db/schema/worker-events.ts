import {
  pgTable,
  text,
  timestamp,
  integer,
  bigserial,
  jsonb,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { projects } from "./projects-teams";
import { pages } from "./onpage-cwv-sitemaps";
import { projectGscProperties } from "./gsc";

export const workerTaskEvents = pgTable(
  "worker_task_events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    cuid: text("cuid")
      .notNull()
      .$defaultFn(() => createId()),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    source: text("source").notNull(),
    eventType: text("event_type").notNull(),
    taskName: text("task_name").notNull(),
    queueName: text("queue_name"),
    jobId: text("job_id"),
    cronExpression: text("cron_expression"),
    triggeredBy: text("triggered_by"),
    projectId: integer("project_id").references(() => projects.id, {
      onDelete: "set null",
    }),
    projectGscPropertyId: integer("project_gsc_property_id").references(
      () => projectGscProperties.id,
      { onDelete: "set null" },
    ),
    pageId: integer("page_id").references(() => pages.id, {
      onDelete: "set null",
    }),
    status: text("status").notNull().default("pending"),
    durationMs: integer("duration_ms"),
    attempts: integer("attempts"),
    summary: jsonb("summary"),
    errorMessage: text("error_message"),
  },
  (table) => ({
    cuidUnique: uniqueIndex("worker_task_events_cuid_unique").on(table.cuid),
    createdAtIdx: index("worker_task_events_created_at_idx").on(
      table.createdAt.desc(),
    ),
    taskCreatedAtIdx: index("worker_task_events_task_created_at_idx").on(
      table.taskName,
      table.createdAt.desc(),
    ),
    statusCreatedAtIdx: index("worker_task_events_status_created_at_idx").on(
      table.status,
      table.createdAt.desc(),
    ),
    // worker_task_event.repo.ts#listBySerpKeywordId filters on this JSONB
    // extraction cast to int; none of the indexes above can serve it, so the
    // DataForSEO admin keyword-tasks panel sequentially scanned the whole
    // table. Partial because only SERP events carry the key at all -- the
    // planner proves the predicate from the strict `= ?` on the same
    // expression, verified with EXPLAIN before this was written.
    serpKeywordIdIdx: index("worker_task_events_serp_keyword_id_idx")
      .on(
        sql`((${table.summary}->>'serpKeywordId')::int)`,
        table.createdAt.desc(),
        table.id.desc(),
      )
      .where(sql`${table.summary}->>'serpKeywordId' IS NOT NULL`),
  }),
);
