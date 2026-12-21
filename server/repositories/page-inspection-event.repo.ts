import { and, asc, desc, eq, getTableColumns, gte, sql } from "drizzle-orm";

import { db } from "#server/db";
import { pageInspectionEvents } from "#server/db/schema.postgres";
import { sqlList } from "#server/repositories/sql-list";

export type PageInspectionEventRow = typeof pageInspectionEvents.$inferSelect;
export type PageInspectionEventInsert =
  typeof pageInspectionEvents.$inferInsert;

/**
 * A stored inspection without `raw`, Google's whole answer: it is kept for
 * later reading, can be large, and no list or history needs it.
 */
export type PageInspectionRecordRow = Omit<PageInspectionEventRow, "raw">;

const { raw: _raw, ...recordColumns } = getTableColumns(pageInspectionEvents);

/** Appends one inspection (or one failed attempt) to a page's history. */
export async function insertInspection(
  values: PageInspectionEventInsert,
): Promise<void> {
  await db.insert(pageInspectionEvents).values(values);
}

/** Appends one inspection and returns the stored row. */
export async function insertInspectionReturning(
  values: PageInspectionEventInsert,
): Promise<PageInspectionRecordRow> {
  const [row] = await db
    .insert(pageInspectionEvents)
    .values(values)
    .returning(recordColumns);
  return row!;
}

/**
 * The successful inspections of one page, newest first: its history. Failed
 * attempts carry no reading and are left out.
 */
export async function listHistoryForPage(
  pageId: number,
  limit: number,
): Promise<PageInspectionRecordRow[]> {
  return db
    .select(recordColumns)
    .from(pageInspectionEvents)
    .where(
      and(
        eq(pageInspectionEvents.pageId, pageId),
        sql`${pageInspectionEvents.errorMessage} is null`,
      ),
    )
    .orderBy(desc(pageInspectionEvents.capturedAt))
    .limit(limit);
}

/** The newest successful inspections of a project, any page, newest first. */
export async function listRecentForProject(
  projectId: number,
  limit: number,
): Promise<PageInspectionRecordRow[]> {
  return db
    .select(recordColumns)
    .from(pageInspectionEvents)
    .where(
      and(
        eq(pageInspectionEvents.projectId, projectId),
        sql`${pageInspectionEvents.errorMessage} is null`,
      ),
    )
    .orderBy(desc(pageInspectionEvents.capturedAt))
    .limit(limit);
}

export type LatestVerdictRow = {
  pageId: number;
  verdict: string | null;
  capturedAt: Date;
};

/** How far back the pages list looks for a page's latest inspection. */
export const LATEST_VERDICT_LOOKBACK_DAYS = 90;

/**
 * Per page, the verdict of its newest successful inspection within the last
 * `LATEST_VERDICT_LOOKBACK_DAYS`: one `DISTINCT ON` pass. A page not
 * inspected in that time has no row. Bounded below because
 * `page_inspection_events` is a hypertable.
 */
export async function listLatestVerdictsForProject(
  projectId: number,
  now: Date = new Date(),
): Promise<LatestVerdictRow[]> {
  const rows = await db.execute<{
    page_id: number;
    verdict: string | null;
    captured_ms: number;
  }>(sql`
    select distinct on (e.page_id)
      e.page_id, e.verdict,
      (extract(epoch from e.captured_at) * 1000)::float8 as captured_ms
    from page_inspection_events e
    where e.project_id = ${projectId}
      and e.captured_at >= ${new Date(now.getTime() - LATEST_VERDICT_LOOKBACK_DAYS * 86_400_000).toISOString()}::timestamptz
      and e.error_message is null
    order by e.page_id, e.captured_at desc
  `);
  return rows.map((row) => ({
    pageId: Number(row.page_id),
    verdict: row.verdict,
    capturedAt: new Date(Number(row.captured_ms)),
  }));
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
      (extract(epoch from li.last_captured_at) * 1000)::float8 as last_inspected_ms,
      coalesce(im.impressions, 0) as impressions
    from pages p
    left join (
      select e.page_id, max(e.captured_at) as last_captured_at
      from page_inspection_events e
      where e.project_id = ${args.projectId}
        and e.captured_at >= ${args.lookbackFrom.toISOString()}::timestamptz
      group by e.page_id
    ) li on li.page_id = p.id
    left join (
      select g.page_id, sum(g.impressions) as impressions
      from gsc_daily_page g
      where g.project_gsc_property_id = ${args.gscPropertyId}
        and g.date >= ${args.impressionsFromDate}::date
      group by g.page_id
    ) im on im.page_id = p.id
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
): Promise<PageInspectionRecordRow | null> {
  const [row] = await db
    .select(recordColumns)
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

/** How far before a window a page's last reading still counts as its baseline. */
export const BASELINE_LOOKBACK_DAYS = 90;

/**
 * Per page, the newest successful reading from before `since` (within
 * `BASELINE_LOOKBACK_DAYS`). A page inspected less often than the window is
 * long has only one reading inside it; this is what that reading is set
 * against. Bounded below because `page_inspection_events` is a hypertable.
 */
export async function listBaselineReadings(
  projectId: number,
  since: Date,
): Promise<InspectionReadingRow[]> {
  const lowerBound = new Date(
    since.getTime() - BASELINE_LOOKBACK_DAYS * 86_400_000,
  );
  const rows = await db.execute<{
    page_id: number;
    captured_ms: number;
    verdict: string | null;
    coverage_state: string | null;
    google_canonical: string | null;
    rich_result_issues: PageInspectionEventRow["richResultIssues"];
  }>(sql`
    select distinct on (e.page_id)
      e.page_id, (extract(epoch from e.captured_at) * 1000)::float8 as captured_ms,
      e.verdict, e.coverage_state, e.google_canonical, e.rich_result_issues
    from page_inspection_events e
    where e.project_id = ${projectId}
      and e.captured_at < ${since.toISOString()}::timestamptz
      and e.captured_at >= ${lowerBound.toISOString()}::timestamptz
      and e.error_message is null
    order by e.page_id, e.captured_at desc
  `);

  return rows.map((row) => ({
    pageId: Number(row.page_id),
    capturedMs: Number(row.captured_ms),
    verdict: row.verdict,
    coverageState: row.coverage_state,
    googleCanonical: row.google_canonical,
    richResultIssues: row.rich_result_issues,
    errorMessage: null,
  }));
}

export type PageReferrerRow = {
  url: string;
  referringUrls: string[] | null;
};

/**
 * The pages Google says it found a link on, from the newest successful
 * inspection of each of the given project page URLs.
 */
export async function listLatestReferrersByUrls(
  projectId: number,
  pageUrls: string[],
  now: Date = new Date(),
): Promise<PageReferrerRow[]> {
  if (pageUrls.length === 0) return [];

  return (await db.execute(sql`
    select distinct on (p.url) p.url, e.referring_urls as "referringUrls"
    from pages p
    join page_inspection_events e
      on e.page_id = p.id and e.project_id = p.project_id
    where p.project_id = ${projectId}
      and p.url in (${sqlList(pageUrls)})
      and e.captured_at >= ${new Date(now.getTime() - LATEST_VERDICT_LOOKBACK_DAYS * 86_400_000).toISOString()}::timestamptz
      and e.error_message is null
    order by p.url, e.captured_at desc
  `)) as unknown as PageReferrerRow[];
}
