import { and, asc, count, eq, inArray } from "drizzle-orm";

import { db } from "#server/db";
import { auditFrontier } from "#server/db/schema.postgres";

export type AuditFrontierRow = typeof auditFrontier.$inferSelect;
export type NewAuditFrontierRow = typeof auditFrontier.$inferInsert;
export type AuditFrontierState = AuditFrontierRow["state"];

/** The pool or a transaction. */
export type AuditExecutor = Pick<
  typeof db,
  "insert" | "update" | "select" | "delete"
>;

/** Keeps one statement below the parameter limit of the protocol. */
const CHUNK = 1_000;

/**
 * Adds the URLs the run has not seen yet, at most `room` of them. `rows` hold
 * each URL once; `overflow` are the new URLs that no longer fitted.
 */
export async function addUpTo(
  runId: number,
  rows: NewAuditFrontierRow[],
  room: number,
  executor: AuditExecutor = db,
): Promise<{ added: number; overflow: string[] }> {
  let wanted = rows;
  let overflow: string[] = [];

  if (rows.length > room) {
    const seen = new Set<string>();
    for (let i = 0; i < rows.length; i += CHUNK) {
      const found = await executor
        .select({ url: auditFrontier.url })
        .from(auditFrontier)
        .where(
          and(
            eq(auditFrontier.runId, runId),
            inArray(
              auditFrontier.url,
              rows.slice(i, i + CHUNK).map((row) => row.url),
            ),
          ),
        );
      for (const { url } of found) seen.add(url);
    }
    const fresh = rows.filter((row) => !seen.has(row.url));
    const fits = Math.max(room, 0);
    wanted = fresh.slice(0, fits);
    overflow = fresh.slice(fits).map((row) => row.url);
  }

  let added = 0;
  for (let i = 0; i < wanted.length; i += CHUNK) {
    const inserted = await executor
      .insert(auditFrontier)
      .values(wanted.slice(i, i + CHUNK))
      .onConflictDoNothing()
      .returning({ id: auditFrontier.id });
    added += inserted.length;
  }

  return { added, overflow };
}

/** Takes the next URL. One delivery owns a run, so no row lock is needed. */
export async function claimNext(
  runId: number,
): Promise<AuditFrontierRow | null> {
  const rows = await db
    .select()
    .from(auditFrontier)
    .where(
      and(eq(auditFrontier.runId, runId), eq(auditFrontier.state, "pending")),
    )
    .orderBy(
      asc(auditFrontier.priority),
      asc(auditFrontier.depth),
      asc(auditFrontier.id),
    )
    .limit(1);
  const next = rows[0];
  if (!next) return null;
  await setState(next.id, "in_flight");
  return next;
}

export async function setState(
  id: number,
  state: AuditFrontierState,
  executor: AuditExecutor = db,
): Promise<void> {
  await executor
    .update(auditFrontier)
    .set({ state })
    .where(eq(auditFrontier.id, id));
}

export async function findByUrl(
  runId: number,
  url: string,
): Promise<AuditFrontierRow | null> {
  const rows = await db
    .select()
    .from(auditFrontier)
    .where(and(eq(auditFrontier.runId, runId), eq(auditFrontier.url, url)))
    .limit(1);
  return rows[0] ?? null;
}

/** What was in flight when the worker stopped is tried again. */
export async function resetInFlight(runId: number): Promise<void> {
  await db
    .update(auditFrontier)
    .set({ state: "pending" })
    .where(
      and(eq(auditFrontier.runId, runId), eq(auditFrontier.state, "in_flight")),
    );
}

export async function countByState(
  runId: number,
): Promise<Record<AuditFrontierState, number>> {
  const rows = await db
    .select({ state: auditFrontier.state, total: count() })
    .from(auditFrontier)
    .where(eq(auditFrontier.runId, runId))
    .groupBy(auditFrontier.state);
  const counts = {
    pending: 0,
    in_flight: 0,
    done: 0,
    robots: 0,
    excluded: 0,
  };
  for (const row of rows) counts[row.state] = row.total;
  return counts;
}

export async function removeByRun(runId: number): Promise<void> {
  await db.delete(auditFrontier).where(eq(auditFrontier.runId, runId));
}
