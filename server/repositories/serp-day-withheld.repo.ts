import { and, eq, notExists, sql, type AnyColumn, type SQL } from "drizzle-orm";

import { db } from "#server/db";
import { serpDayWithheld } from "#server/db/schema.postgres";

export type WithheldDay = {
  projectId: number;
  serpKeywordId: number;
  date: string;
};

/** Writes the withheld days; an existing row stays as it is. */
export async function insertIgnoringDuplicates(
  rows: WithheldDay[],
): Promise<void> {
  if (rows.length === 0) return;
  await db.insert(serpDayWithheld).values(rows).onConflictDoNothing();
}

/**
 * The same days again for another date. The import path calls it when the
 * measured date differs from the day the task was posted, so a result that a
 * project was not charged for stays hidden on the day it is stored under.
 */
export async function copyToDate(
  serpKeywordId: number,
  fromDate: string,
  toDate: string,
): Promise<void> {
  await db.execute(sql`
    insert into serp_day_withheld (project_id, serp_keyword_id, date)
    select project_id, serp_keyword_id, ${toDate}::date
    from serp_day_withheld
    where serp_keyword_id = ${serpKeywordId} and date = ${fromDate}::date
    on conflict do nothing
  `);
}

/**
 * The predicate every project-scoped read of `serp_measurements` and
 * `serp_rankings` adds: a row is hidden from `projectId` when a withheld day
 * exists for its unit and date. Returns `undefined` (no filter) when no project
 * is given, which is what an admin or system read wants.
 *
 * Reads apply it before `carryForwardRankings`, so a withheld result never
 * reaches a day the project is filled forward onto.
 */
export function visibleTo(
  projectId: number | undefined,
  unitColumn: AnyColumn,
  dateColumn: AnyColumn,
): SQL | undefined {
  if (projectId === undefined) return undefined;
  return notExists(
    db
      .select({ one: sql`1` })
      .from(serpDayWithheld)
      .where(
        and(
          eq(serpDayWithheld.projectId, projectId),
          eq(serpDayWithheld.serpKeywordId, unitColumn),
          eq(serpDayWithheld.date, dateColumn),
        ),
      ),
  );
}
