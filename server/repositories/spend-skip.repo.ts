import { and, eq, gte, sql } from "drizzle-orm";

import { db } from "#server/db";
import { spendSkips } from "#server/db/schema.postgres";

export type SpendSkipRow = typeof spendSkips.$inferSelect;

export type SkipIncrement = {
  projectId: number | null;
  feature: string;
  scope: string;
  /** The UTC day for a daily limit, else the first UTC day of the month. */
  periodStart: string;
  /** Units the latest run skipped. */
  units: number;
};

/**
 * One row per project, feature, scope and period, counted up on every skipped
 * run. `units` is what this run skipped; a second run on the same UTC day keeps
 * the larger number, so a small retry cannot hide what the night's run skipped.
 */
export async function recordSkips(
  skips: SkipIncrement[],
  now: Date,
): Promise<void> {
  if (skips.length === 0) return;
  await db
    .insert(spendSkips)
    .values(
      skips.map((skip) => ({
        ...skip,
        occurrences: 1,
        firstAt: now,
        lastAt: now,
      })),
    )
    .onConflictDoUpdate({
      target: [
        spendSkips.projectId,
        spendSkips.feature,
        spendSkips.scope,
        spendSkips.periodStart,
      ],
      set: {
        units: sql`case when ${spendSkips.lastAt}::date = excluded.last_at::date
          then greatest(${spendSkips.units}, excluded.units)
          else excluded.units end`,
        occurrences: sql`${spendSkips.occurrences} + 1`,
        lastAt: sql`excluded.last_at`,
      },
    });
}

/** The skips of one project in the month that starts on `periodStart`. */
export async function listForProject(
  projectId: number,
  periodStart: string,
): Promise<SpendSkipRow[]> {
  return db
    .select()
    .from(spendSkips)
    .where(
      and(
        eq(spendSkips.projectId, projectId),
        gte(spendSkips.periodStart, periodStart),
      ),
    );
}
