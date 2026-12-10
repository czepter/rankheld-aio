import { and, asc, desc, eq, gte, sql } from "drizzle-orm";

import { db } from "#server/db";
import { pageInspectionEvents } from "#server/db/schema.postgres";

export type PageInspectionEventRow = typeof pageInspectionEvents.$inferSelect;
export type PageInspectionEventInsert =
  typeof pageInspectionEvents.$inferInsert;

/** Appends one inspection (or one failed attempt) to a page's history. */
export async function insertInspection(
  values: PageInspectionEventInsert,
): Promise<void> {
  await db.insert(pageInspectionEvents).values(values);
}

/** A page of a project with what the inspection policy needs to rank it. */
export type InspectionCandidateRow = {
  pageId: number;
  url: string;
  /** Null when the page was never inspected. */
  lastInspectedAt: Date | null;
  impressions28d: number;
};

/**
 * The project's pages that still answer (a status below 400, or none read
 * yet), with the time of their newest inspection (a failed attempt counts, so
 * a URL Google keeps rejecting does not eat the budget every day) and their impressions over
 * the last 28 days on this property. The hypertable is bounded below by
 * `lookbackFrom`: an inspection older than that counts as none.
 */
export async function listInspectionCandidates(args: {
  projectId: number;
  gscPropertyId: number;
  lookbackFrom: Date;
  impressionsFromDate: string;
}): Promise<InspectionCandidateRow[]> {
  const rows = await db.execute<{
    page_id: number;
    url: string;
    last_inspected_ms: number | null;
    impressions: string | null;
  }>(sql`
    select p.id as page_id, p.url,
      (select (extract(epoch from max(e.captured_at)) * 1000)::float8
         from page_inspection_events e
         where e.page_id = p.id
           and e.captured_at >= ${args.lookbackFrom.toISOString()}::timestamptz) as last_inspected_ms,
      (select coalesce(sum(g.impressions), 0)
         from gsc_daily_page g
         where g.project_gsc_property_id = ${args.gscPropertyId}
           and g.page_id = p.id
           and g.date >= ${args.impressionsFromDate}::date) as impressions
    from pages p
    where p.project_id = ${args.projectId}
      and (p.status_code is null or p.status_code < 400)
  `);

  return rows.map((row) => ({
    pageId: Number(row.page_id),
    url: row.url,
    lastInspectedAt:
      row.last_inspected_ms === null ? null : new Date(row.last_inspected_ms),
    impressions28d: Number(row.impressions ?? 0),
  }));
}

/** The newest inspection of one page, failed attempts included, or null. */
export async function findLatestForPage(
  pageId: number,
  lookbackFrom: Date,
): Promise<PageInspectionEventRow | null> {
  const [row] = await db
    .select()
    .from(pageInspectionEvents)
    .where(
      and(
        eq(pageInspectionEvents.pageId, pageId),
        gte(pageInspectionEvents.capturedAt, lookbackFrom),
      ),
    )
    .orderBy(desc(pageInspectionEvents.capturedAt))
    .limit(1);
  return row ?? null;
}

/** The newest inspection that read something, or null. */
export async function findLatestSuccessfulForPage(
  pageId: number,
  lookbackFrom: Date,
): Promise<PageInspectionEventRow | null> {
  const [row] = await db
    .select()
    .from(pageInspectionEvents)
    .where(
      and(
        eq(pageInspectionEvents.pageId, pageId),
        gte(pageInspectionEvents.capturedAt, lookbackFrom),
        sql`${pageInspectionEvents.errorMessage} is null`,
      ),
    )
    .orderBy(desc(pageInspectionEvents.capturedAt))
    .limit(1);
  return row ?? null;
}

/** One reading for the event derivation, with its time as epoch ms. */
export type InspectionReadingRow = {
  pageId: number;
  capturedMs: number;
  verdict: string | null;
  coverageState: string | null;
  googleCanonical: string | null;
  richResultIssues: PageInspectionEventRow["richResultIssues"];
  errorMessage: string | null;
};

/**
 * Every inspection of a project since `since`, oldest first per page.
 * Bounded below because `page_inspection_events` is a hypertable.
 */
export async function listReadingsSince(
  projectId: number,
  since: Date,
): Promise<InspectionReadingRow[]> {
  const rows = await db
    .select({
      pageId: pageInspectionEvents.pageId,
      capturedAt: pageInspectionEvents.capturedAt,
      verdict: pageInspectionEvents.verdict,
      coverageState: pageInspectionEvents.coverageState,
      googleCanonical: pageInspectionEvents.googleCanonical,
      richResultIssues: pageInspectionEvents.richResultIssues,
      errorMessage: pageInspectionEvents.errorMessage,
    })
    .from(pageInspectionEvents)
    .where(
      and(
        eq(pageInspectionEvents.projectId, projectId),
        gte(pageInspectionEvents.capturedAt, since),
      ),
    )
    .orderBy(
      asc(pageInspectionEvents.pageId),
      asc(pageInspectionEvents.capturedAt),
    );

  return rows.map(({ capturedAt, ...rest }) => ({
    ...rest,
    capturedMs: capturedAt.getTime(),
  }));
}
