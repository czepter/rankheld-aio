import { and, desc, eq, inArray } from "drizzle-orm";

import { db } from "#server/db";
import { domainMetrics } from "#server/db/schema.postgres";

export type DomainMetricRow = typeof domainMetrics.$inferSelect;
export type NewDomainMetricRow = typeof domainMetrics.$inferInsert;

/**
 * Takes the day of a reading before anything is paid for. `null` when it is
 * taken already.
 */
export async function claim(
  values: NewDomainMetricRow,
): Promise<DomainMetricRow | null> {
  const [row] = await db
    .insert(domainMetrics)
    .values(values)
    .onConflictDoNothing()
    .returning();
  return row ?? null;
}

export async function update(
  id: number,
  values: Partial<NewDomainMetricRow>,
): Promise<void> {
  await db.update(domainMetrics).set(values).where(eq(domainMetrics.id, id));
}

/** Gives the day back: nothing was paid, a later run may try again. */
export async function release(id: number): Promise<void> {
  await db.delete(domainMetrics).where(eq(domainMetrics.id, id));
}

/** Writes a reading, replacing an earlier one of the same day. */
export async function upsert(values: NewDomainMetricRow): Promise<void> {
  await db
    .insert(domainMetrics)
    .values(values)
    .onConflictDoUpdate({
      target: [
        domainMetrics.projectId,
        domainMetrics.domain,
        domainMetrics.day,
        domainMetrics.source,
      ],
      set: values,
    });
}

/** Finished readings of these domains, newest first. */
export async function listDone(
  projectId: number,
  domains: string[],
): Promise<DomainMetricRow[]> {
  if (domains.length === 0) return [];
  return db
    .select()
    .from(domainMetrics)
    .where(
      and(
        eq(domainMetrics.projectId, projectId),
        eq(domainMetrics.state, "done"),
        inArray(domainMetrics.domain, domains),
      ),
    )
    .orderBy(desc(domainMetrics.day), desc(domainMetrics.fetchedAt));
}

export async function listWatchHistory(
  projectId: number,
  domain: string,
  limit: number,
): Promise<DomainMetricRow[]> {
  return db
    .select()
    .from(domainMetrics)
    .where(
      and(
        eq(domainMetrics.projectId, projectId),
        eq(domainMetrics.domain, domain),
        eq(domainMetrics.source, "watch"),
        eq(domainMetrics.state, "done"),
      ),
    )
    .orderBy(desc(domainMetrics.day))
    .limit(limit);
}

/** The day of the last attempt of the watch, paid or not finished. */
export async function lastWatchDay(projectId: number): Promise<string | null> {
  const [row] = await db
    .select({ day: domainMetrics.day })
    .from(domainMetrics)
    .where(
      and(
        eq(domainMetrics.projectId, projectId),
        eq(domainMetrics.source, "watch"),
      ),
    )
    .orderBy(desc(domainMetrics.day))
    .limit(1);
  return row?.day ?? null;
}
