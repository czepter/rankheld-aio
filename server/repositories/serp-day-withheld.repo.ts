import {
  and,
  asc,
  between,
  eq,
  notExists,
  sql,
  type AnyColumn,
  type SQL,
} from "drizzle-orm";

import { db } from "#server/db";
import { serpDayWithheld } from "#server/db/schema.postgres";

export type WithheldDay = {
  projectId: number;
  serpKeywordId: number;
  date: string;
};

const valuesOf = (rows: WithheldDay[]) =>
  sql.join(
    rows.map(
      (row) =>
        sql`(${row.projectId}::int, ${row.serpKeywordId}::int, ${row.date}::date)`,
    ),
    sql`, `,
  );

/**
 * Writes the withheld days; an existing row stays as it is.
 *
 * A project that was already charged for this unit's task on that UTC day is
 * never withheld: it paid for a result that is stored under that day, and a
 * later check of the same day that leaves it out must not hide what it paid
 * for. (The charge is found through the task log: the entry carries the task
 * id, the log row carries the unit.)
 */
export async function insertUnlessCharged(rows: WithheldDay[]): Promise<void> {
  if (rows.length === 0) return;
  await db.execute(sql`
    insert into serp_day_withheld (project_id, serp_keyword_id, date)
    select v.project_id, v.serp_keyword_id, v.date
    from (values ${valuesOf(rows)}) as v(project_id, serp_keyword_id, date)
    where not exists (
      select 1
      from provider_charges c
      join provider_cost_entries e on e.id = c.entry_id
      join serp_task_log l on l.provider_task_id = e.external_task_id
      where c.project_id = v.project_id
        and l.serp_keyword_id = v.serp_keyword_id
        and (e.created_at at time zone 'UTC')::date = v.date
    )
    on conflict do nothing
  `);
}

/**
 * Removes withheld days. Called when a project is charged for a unit's task:
 * the day it was withheld by an earlier check is now one it paid for.
 */
export async function deleteDays(rows: WithheldDay[]): Promise<void> {
  if (rows.length === 0) return;
  await db.execute(sql`
    delete from serp_day_withheld w
    using (values ${valuesOf(rows)}) as v(project_id, serp_keyword_id, date)
    where w.project_id = v.project_id
      and w.serp_keyword_id = v.serp_keyword_id
      and w.date = v.date
  `);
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

/**
 * The days in `[from, to]` on which `projectId` does not see this unit's
 * result because of a spend limit. Dates only: the rank itself stays hidden.
 */
export async function listDates(
  projectId: number,
  serpKeywordId: number,
  from: string,
  to: string,
): Promise<string[]> {
  const rows = await db
    .select({ date: serpDayWithheld.date })
    .from(serpDayWithheld)
    .where(
      and(
        eq(serpDayWithheld.projectId, projectId),
        eq(serpDayWithheld.serpKeywordId, serpKeywordId),
        between(serpDayWithheld.date, from, to),
      ),
    )
    .orderBy(asc(serpDayWithheld.date));
  return rows.map((row) => row.date);
}
