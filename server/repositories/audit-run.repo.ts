import { and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";

import { db } from "#server/db";
import { auditRuns } from "#server/db/schema.postgres";

export type AuditRunRow = typeof auditRuns.$inferSelect;
export type NewAuditRun = typeof auditRuns.$inferInsert;

const ACTIVE = ["queued", "running"] as const;

const isActive = inArray(auditRuns.status, [...ACTIVE]);

/** Throws a unique violation while the project already has an active run. */
export async function insert(values: NewAuditRun): Promise<AuditRunRow> {
  const rows = await db.insert(auditRuns).values(values).returning();
  return rows[0]!;
}

export async function findById(id: number): Promise<AuditRunRow | null> {
  const rows = await db
    .select()
    .from(auditRuns)
    .where(eq(auditRuns.id, id))
    .limit(1);
  return rows[0] ?? null;
}

export async function findByCuidAndProject(
  cuid: string,
  projectId: number,
): Promise<AuditRunRow | null> {
  const rows = await db
    .select()
    .from(auditRuns)
    .where(and(eq(auditRuns.cuid, cuid), eq(auditRuns.projectId, projectId)))
    .limit(1);
  return rows[0] ?? null;
}

export async function findActiveByProject(
  projectId: number,
): Promise<AuditRunRow | null> {
  const rows = await db
    .select()
    .from(auditRuns)
    .where(and(eq(auditRuns.projectId, projectId), isActive))
    .limit(1);
  return rows[0] ?? null;
}

/** Newest first. */
export async function listByProject(
  projectId: number,
  options: { beforeId?: number; limit: number },
): Promise<AuditRunRow[]> {
  return db
    .select()
    .from(auditRuns)
    .where(
      and(
        eq(auditRuns.projectId, projectId),
        options.beforeId ? lt(auditRuns.id, options.beforeId) : undefined,
      ),
    )
    .orderBy(desc(auditRuns.id))
    .limit(options.limit);
}

/**
 * Hands an active run to one delivery of its job. A run that was already
 * running is being resumed.
 */
export async function claim(
  id: number,
  workerToken: string,
  now: Date,
): Promise<AuditRunRow | null> {
  const rows = await db
    .update(auditRuns)
    .set({
      status: "running",
      workerToken,
      heartbeatAt: now,
      startedAt: sql`coalesce(${auditRuns.startedAt}, ${now.toISOString()}::timestamp)`,
      resumeCount: sql`case when ${auditRuns.status} = 'running' then ${auditRuns.resumeCount} + 1 else ${auditRuns.resumeCount} end`,
      updatedAt: now,
    })
    .where(and(eq(auditRuns.id, id), isActive))
    .returning();
  return rows[0] ?? null;
}

/** Writes only while this delivery still owns the running run. */
export async function updateOwned(
  id: number,
  workerToken: string,
  values: Partial<NewAuditRun>,
): Promise<boolean> {
  const rows = await db
    .update(auditRuns)
    .set({ ...values, updatedAt: new Date() })
    .where(
      and(
        eq(auditRuns.id, id),
        eq(auditRuns.workerToken, workerToken),
        eq(auditRuns.status, "running"),
      ),
    )
    .returning({ id: auditRuns.id });
  return rows.length > 0;
}

/** Ends an active run; `null` when it already ended or changed owner. */
export async function finish(
  id: number,
  values: Partial<NewAuditRun>,
  workerToken?: string,
): Promise<AuditRunRow | null> {
  const rows = await db
    .update(auditRuns)
    .set({ ...values, updatedAt: new Date() })
    .where(
      and(
        eq(auditRuns.id, id),
        isActive,
        workerToken ? eq(auditRuns.workerToken, workerToken) : undefined,
      ),
    )
    .returning();
  return rows[0] ?? null;
}

/** Counters written after a run ended, such as those of its link graph. */
export async function update(
  id: number,
  values: Partial<NewAuditRun>,
): Promise<void> {
  await db
    .update(auditRuns)
    .set({ ...values, updatedAt: new Date() })
    .where(eq(auditRuns.id, id));
}

/**
 * Replaces one key of the summary, leaving the rest. A statement of its own:
 * the counters of a run's Lighthouse measurements change while no worker owns
 * the run.
 */
export async function setSummaryPart(
  id: number,
  key: string,
  value: unknown,
): Promise<void> {
  await db
    .update(auditRuns)
    .set({
      summary: sql`coalesce(${auditRuns.summary}, '{}'::jsonb) || jsonb_build_object(${key}::text, ${JSON.stringify(value)}::jsonb)`,
      updatedAt: new Date(),
    })
    .where(eq(auditRuns.id, id));
}

export async function requestCancel(id: number, now: Date): Promise<void> {
  await db
    .update(auditRuns)
    .set({ cancelRequestedAt: now, updatedAt: now })
    .where(and(eq(auditRuns.id, id), isActive));
}

export async function remove(id: number): Promise<void> {
  await db.delete(auditRuns).where(eq(auditRuns.id, id));
}

/** The last completed run before `id` whose findings are still there. */
export async function findPreviousEvaluated(
  projectId: number,
  id: number,
): Promise<AuditRunRow | null> {
  const rows = await db
    .select()
    .from(auditRuns)
    .where(
      and(
        eq(auditRuns.projectId, projectId),
        lt(auditRuns.id, id),
        eq(auditRuns.status, "completed"),
        isNull(auditRuns.prunedAt),
        sql`${auditRuns.summary} ? 'findings'`,
      ),
    )
    .orderBy(desc(auditRuns.id))
    .limit(1);
  return rows[0] ?? null;
}

export async function findLatestCompleted(
  projectId: number,
): Promise<AuditRunRow | null> {
  const rows = await db
    .select()
    .from(auditRuns)
    .where(
      and(
        eq(auditRuns.projectId, projectId),
        eq(auditRuns.status, "completed"),
      ),
    )
    .orderBy(desc(auditRuns.id))
    .limit(1);
  return rows[0] ?? null;
}

/** Ended runs that still hold their pages, newest first. */
export async function listEndedUnpruned(
  projectId: number,
): Promise<Pick<AuditRunRow, "id" | "status">[]> {
  return db
    .select({ id: auditRuns.id, status: auditRuns.status })
    .from(auditRuns)
    .where(
      and(
        eq(auditRuns.projectId, projectId),
        isNull(auditRuns.prunedAt),
        sql`${auditRuns.status} not in ('queued', 'running')`,
      ),
    )
    .orderBy(desc(auditRuns.id));
}

/** Active runs that no worker has touched since `before`. */
export async function listSilent(before: Date): Promise<AuditRunRow[]> {
  return db
    .select()
    .from(auditRuns)
    .where(
      or(
        and(eq(auditRuns.status, "running"), lt(auditRuns.heartbeatAt, before)),
        and(eq(auditRuns.status, "queued"), lt(auditRuns.createdAt, before)),
      ),
    );
}
