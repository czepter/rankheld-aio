import { and, asc, desc, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";

import { db } from "#server/db";
import { auditPageStates, auditRuns } from "#server/db/schema.postgres";
import type { AuditFindingExecutor } from "#server/repositories/audit-finding.repo";

export type AuditPageStateRow = typeof auditPageStates.$inferSelect;
export type NewAuditPageState = typeof auditPageStates.$inferInsert;

const CHUNK = 1_000;

export async function replaceByRun(
  runId: number,
  rows: NewAuditPageState[],
  executor: AuditFindingExecutor = db,
): Promise<void> {
  await executor
    .delete(auditPageStates)
    .where(eq(auditPageStates.runId, runId));
  for (let i = 0; i < rows.length; i += CHUNK) {
    await executor.insert(auditPageStates).values(rows.slice(i, i + CHUNK));
  }
}

export async function listByRuns(
  runIds: number[],
  urls?: string[],
): Promise<AuditPageStateRow[]> {
  if (runIds.length === 0 || urls?.length === 0) return [];
  return db
    .select()
    .from(auditPageStates)
    .where(
      and(
        inArray(auditPageStates.runId, runIds),
        urls ? inArray(auditPageStates.url, urls) : undefined,
      ),
    )
    .orderBy(asc(auditPageStates.url));
}

/** The project's runs that recorded states, newest first. */
export async function listRecordedRuns(args: {
  projectId: number;
  beforeRunId?: number;
  limit: number;
}): Promise<
  {
    id: number;
    cuid: string;
    startedAt: Date | null;
    judgedChecks: string[];
  }[]
> {
  const rows = await db
    .select({
      id: auditRuns.id,
      cuid: auditRuns.cuid,
      startedAt: auditRuns.startedAt,
      judgedChecks: auditRuns.judgedChecks,
    })
    .from(auditRuns)
    .where(
      and(
        eq(auditRuns.projectId, args.projectId),
        isNotNull(auditRuns.judgedChecks),
        args.beforeRunId ? lt(auditRuns.id, args.beforeRunId) : undefined,
      ),
    )
    .orderBy(desc(auditRuns.id))
    .limit(args.limit);

  return rows.map((row) => ({ ...row, judgedChecks: row.judgedChecks! }));
}

/** How many pages of each run are red, yellow or unchecked for one check. */
export async function countByCheck(runIds: number[], checkId: string) {
  if (runIds.length === 0) return [];
  const listed = (column: unknown) =>
    sql<number>`(count(*) filter (where ${column} @> ${JSON.stringify([checkId])}::jsonb))::int`;

  return db
    .select({
      runId: auditPageStates.runId,
      pages: sql<number>`count(*)::int`,
      red: listed(auditPageStates.red),
      yellow: listed(auditPageStates.yellow),
      unchecked: listed(auditPageStates.unchecked),
    })
    .from(auditPageStates)
    .where(inArray(auditPageStates.runId, runIds))
    .groupBy(auditPageStates.runId);
}
