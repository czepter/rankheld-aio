import { and, count, eq, inArray, sql } from "drizzle-orm";

import { db, runInTransaction } from "#server/db";
import {
  trackedCompetitorDeclines,
  trackedCompetitors,
} from "#server/db/schema.postgres";

export type TrackedCompetitorRow = typeof trackedCompetitors.$inferSelect;
export type NewTrackedCompetitorRow = typeof trackedCompetitors.$inferInsert;
export type TrackedCompetitorDeclineRow =
  typeof trackedCompetitorDeclines.$inferSelect;

/**
 * A project's tracked competitors, ordered by creation order (`id` ascending)
 * so callers that derive a positional index — e.g. `buildCompetitorDetail`'s
 * `competitor.rank`, "Platz im gesamten Feld" — get a stable, deterministic
 * order across identical requests. Without an explicit ORDER BY, Postgres
 * does not guarantee row order. Consumed by `competitors/index.get.ts`.
 */
export async function listByProject(
  projectId: number,
): Promise<Pick<TrackedCompetitorRow, "cuid" | "domain" | "label">[]> {
  return db
    .select({
      cuid: trackedCompetitors.cuid,
      domain: trackedCompetitors.domain,
      label: trackedCompetitors.label,
    })
    .from(trackedCompetitors)
    .where(eq(trackedCompetitors.projectId, projectId))
    .orderBy(trackedCompetitors.id);
}

/** Every tracked-competitor domain for a project. Consumed by `suggestCompetitorDomains`. */
export async function listDomainsByProject(
  projectId: number,
): Promise<{ domain: string }[]> {
  return db
    .select({ domain: trackedCompetitors.domain })
    .from(trackedCompetitors)
    .where(eq(trackedCompetitors.projectId, projectId));
}

/** A tracked competitor's internal id, matched by `(cuid, projectId)`. Consumed by `competitors/[id].delete.ts`. */
export async function findByProjectAndCuid(
  projectId: number,
  cuid: string,
): Promise<{ id: number } | undefined> {
  const rows = await db
    .select({ id: trackedCompetitors.id })
    .from(trackedCompetitors)
    .where(
      and(
        eq(trackedCompetitors.cuid, cuid),
        eq(trackedCompetitors.projectId, projectId),
      ),
    )
    .limit(1);

  return rows[0];
}

/** Inserts one tracked competitor. Throws on a duplicate `(projectId, domain)`, which the caller turns into a 409. */
export async function insert(
  values: NewTrackedCompetitorRow,
): Promise<Pick<TrackedCompetitorRow, "cuid" | "domain" | "label">> {
  const rows = await db.insert(trackedCompetitors).values(values).returning({
    cuid: trackedCompetitors.cuid,
    domain: trackedCompetitors.domain,
    label: trackedCompetitors.label,
  });

  return rows[0]!;
}

/**
 * Inserts one tracked competitor unless the project has the domain already:
 * null then, and the transaction stays usable (a unique violation would abort
 * it).
 */
export async function insertIgnoringDuplicate(
  values: NewTrackedCompetitorRow,
): Promise<Pick<TrackedCompetitorRow, "cuid" | "domain" | "label"> | null> {
  const rows = await db
    .insert(trackedCompetitors)
    .values(values)
    .onConflictDoNothing()
    .returning({
      cuid: trackedCompetitors.cuid,
      domain: trackedCompetitors.domain,
      label: trackedCompetitors.label,
    });
  return rows[0] ?? null;
}

/**
 * Runs `fn` in a transaction that holds the project's competitor lock: a count
 * of the board and the inserts that follow it cannot interleave with another
 * run of the same, so a limit holds when several adds start at once. The lock
 * is released on commit or rollback. Every repository call inside `fn` joins
 * the transaction.
 */
export async function withCompetitorLock<T>(
  projectId: number,
  fn: () => Promise<T>,
): Promise<T> {
  return runInTransaction(async () => {
    await db.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`tracked_competitors:${projectId}`}))`,
    );
    return fn();
  });
}

export async function deleteById(id: number): Promise<void> {
  await db.delete(trackedCompetitors).where(eq(trackedCompetitors.id, id));
}

/** Every declined-domain for a project. Consumed by `suggestCompetitorDomains`. */
export async function listDeclinedDomainsByProject(
  projectId: number,
): Promise<{ domain: string }[]> {
  return db
    .select({ domain: trackedCompetitorDeclines.domain })
    .from(trackedCompetitorDeclines)
    .where(eq(trackedCompetitorDeclines.projectId, projectId));
}

/** Records a decline, idempotently (`onConflictDoNothing` on `(projectId, domain)`). Consumed by `competitors/suggestions/[domain]/decline.post.ts`. */
export async function insertDeclineIgnoringDuplicate(
  projectId: number,
  domain: string,
): Promise<void> {
  await db
    .insert(trackedCompetitorDeclines)
    .values({ projectId, domain })
    .onConflictDoNothing();
}

/** Tracked competitors per project, one query for all given projects. */
export async function countGroupedByProject(
  projectIds: number[],
): Promise<Array<{ projectId: number; total: number }>> {
  if (projectIds.length === 0) return [];
  const rows = await db
    .select({ projectId: trackedCompetitors.projectId, total: count() })
    .from(trackedCompetitors)
    .where(inArray(trackedCompetitors.projectId, projectIds))
    .groupBy(trackedCompetitors.projectId);
  return rows.map((row) => ({
    projectId: row.projectId,
    total: Number(row.total),
  }));
}
