import { and, asc, eq, getTableColumns, lt, sql } from "drizzle-orm";

import { db } from "#server/db";
import { auditLighthouseRuns } from "#server/db/schema.postgres";

export type AuditLighthouseRunRow = typeof auditLighthouseRuns.$inferSelect;
export type NewAuditLighthouseRun = typeof auditLighthouseRuns.$inferInsert;

/** Every column but the payload: a run page lists many of these. */
const { payloadGz: _payload, ...LISTED } = getTableColumns(auditLighthouseRuns);

export type AuditLighthouseRunListed = Omit<
  AuditLighthouseRunRow,
  "payloadGz"
> & { hasPayload: boolean };

/** Rows that exist already are left as they are; returns the new ones. */
export async function insertPending(
  rows: NewAuditLighthouseRun[],
): Promise<AuditLighthouseRunRow[]> {
  if (rows.length === 0) return [];
  return db
    .insert(auditLighthouseRuns)
    .values(rows)
    .onConflictDoNothing()
    .returning();
}

export async function findById(
  id: number,
): Promise<AuditLighthouseRunRow | null> {
  const rows = await db
    .select()
    .from(auditLighthouseRuns)
    .where(eq(auditLighthouseRuns.id, id))
    .limit(1);
  return rows[0] ?? null;
}

export async function listByRun(
  runId: number,
): Promise<AuditLighthouseRunListed[]> {
  const rows = await db
    .select({
      ...LISTED,
      hasPayload: sql<boolean>`${auditLighthouseRuns.payloadGz} is not null`,
    })
    .from(auditLighthouseRuns)
    .where(eq(auditLighthouseRuns.runId, runId))
    .orderBy(asc(auditLighthouseRuns.id));
  return rows as AuditLighthouseRunListed[];
}

/** One row with its payload. */
export async function findWithPayload(
  runId: number,
  id: number,
): Promise<AuditLighthouseRunRow | null> {
  const rows = await db
    .select()
    .from(auditLighthouseRuns)
    .where(
      and(eq(auditLighthouseRuns.runId, runId), eq(auditLighthouseRuns.id, id)),
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function listWithPayloads(
  runId: number,
): Promise<AuditLighthouseRunRow[]> {
  return db
    .select()
    .from(auditLighthouseRuns)
    .where(eq(auditLighthouseRuns.runId, runId))
    .orderBy(asc(auditLighthouseRuns.id));
}

export type AuditLighthouseResult = Partial<
  Pick<
    NewAuditLighthouseRun,
    | "lcp"
    | "fid"
    | "inp"
    | "cls"
    | "fcp"
    | "ttfb"
    | "speedIndex"
    | "tbt"
    | "tti"
    | "performanceScore"
    | "accessibilityScore"
    | "bestPracticesScore"
    | "seoScore"
    | "failedAudits"
    | "payloadGz"
    | "lighthouseVersion"
  >
> & { runDurationMs: number };

export async function markDone(
  id: number,
  result: AuditLighthouseResult,
): Promise<void> {
  await db
    .update(auditLighthouseRuns)
    .set({
      ...result,
      status: "done",
      errorMessage: null,
      measuredAt: new Date(),
    })
    .where(eq(auditLighthouseRuns.id, id));
}

export async function markFailed(
  id: number,
  failure: { errorMessage: string; runDurationMs: number },
): Promise<void> {
  await db
    .update(auditLighthouseRuns)
    .set({
      status: "failed",
      errorMessage: failure.errorMessage.slice(0, 1000),
      runDurationMs: failure.runDurationMs,
      measuredAt: new Date(),
    })
    .where(eq(auditLighthouseRuns.id, id));
}

/**
 * Settles the rows still pending since before `before` as failed and returns
 * the run of each, one entry per row. Such a row has no job left that will fill it in: its
 * job was lost, or it was never queued.
 */
export async function failStalePending(
  before: Date,
  errorMessage: string,
): Promise<number[]> {
  const rows = await db
    .update(auditLighthouseRuns)
    .set({
      status: "failed",
      errorMessage,
      runDurationMs: 0,
      measuredAt: new Date(),
    })
    .where(
      and(
        eq(auditLighthouseRuns.status, "pending"),
        lt(auditLighthouseRuns.createdAt, before),
      ),
    )
    .returning({ runId: auditLighthouseRuns.runId });
  return rows.map((row) => row.runId);
}

export type AuditLighthouseCounts = {
  pending: number;
  done: number;
  failed: number;
  /** Mean performance score of the finished measurements. */
  averageMobile: number | null;
  averageDesktop: number | null;
};

export async function countByRun(
  runId: number,
): Promise<AuditLighthouseCounts> {
  const rows = await db
    .select({
      pending: sql<number>`(count(*) filter (where ${auditLighthouseRuns.status} = 'pending'))::int`,
      done: sql<number>`(count(*) filter (where ${auditLighthouseRuns.status} = 'done'))::int`,
      failed: sql<number>`(count(*) filter (where ${auditLighthouseRuns.status} = 'failed'))::int`,
      averageMobile: sql<
        number | null
      >`(avg(${auditLighthouseRuns.performanceScore}) filter (where ${auditLighthouseRuns.status} = 'done' and ${auditLighthouseRuns.device} = 'mobile'))::float8`,
      averageDesktop: sql<
        number | null
      >`(avg(${auditLighthouseRuns.performanceScore}) filter (where ${auditLighthouseRuns.status} = 'done' and ${auditLighthouseRuns.device} = 'desktop'))::float8`,
    })
    .from(auditLighthouseRuns)
    .where(eq(auditLighthouseRuns.runId, runId));
  return (
    rows[0] ?? {
      pending: 0,
      done: 0,
      failed: 0,
      averageMobile: null,
      averageDesktop: null,
    }
  );
}

export async function removeByRun(runId: number): Promise<void> {
  await db
    .delete(auditLighthouseRuns)
    .where(eq(auditLighthouseRuns.runId, runId));
}
