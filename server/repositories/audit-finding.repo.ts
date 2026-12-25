import {
  and,
  asc,
  between,
  count,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  ne,
  notExists,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { db } from "#server/db";
import {
  auditFindings,
  auditLinks,
  auditPages,
  pages,
} from "#server/db/schema.postgres";

import { STRUCTURED_DATA_CHECK_IDS } from "~~/shared/types/structured-data";

import { clicksByPage } from "./audit-page.repo";

export type AuditFindingRow = typeof auditFindings.$inferSelect;
export type NewAuditFinding = typeof auditFindings.$inferInsert;

/** The pool or a transaction. */
export type AuditFindingExecutor = Pick<
  typeof db,
  "insert" | "update" | "select" | "delete" | "execute"
>;

const CHUNK = 1_000;

/**
 * Rewrites the findings of a run in one transaction. `produce` reads through
 * the same executor, so that it needs no second connection.
 */
export async function replaceByRun(
  runId: number,
  produce: (tx: AuditFindingExecutor) => Promise<void>,
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(auditFindings).where(eq(auditFindings.runId, runId));
    await produce(tx);
  });
}

export async function insertMany(
  rows: NewAuditFinding[],
  executor: AuditFindingExecutor = db,
): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK) {
    await executor
      .insert(auditFindings)
      .values(rows.slice(i, i + CHUNK))
      .onConflictDoNothing();
  }
}

/**
 * Tells the planner about a run that was only just written. Until the next
 * automatic analyze it may take such a run for empty and read one side of a
 * comparison once per row of the other, which takes minutes at 10,000 pages.
 */
export async function analyzeCrawl(
  executor: AuditFindingExecutor = db,
): Promise<void> {
  await executor.execute(sql`analyze ${auditPages}, ${auditLinks}`);
}

export async function analyzeFindings(
  executor: AuditFindingExecutor,
): Promise<void> {
  await executor.execute(sql`analyze ${auditFindings}`);
}

/* ── Queries of the checks that need more than one page ─────────────────── */

export type DuplicateMember = {
  id: number;
  url: string;
  text: string;
  key: string;
  words: number | null;
  size: number;
};

/** Those of `ids` that share a value with another, grouped and by URL. */
export async function listDuplicates(
  runId: number,
  column: "title" | "metaDescription" | "contentHash",
  ids: number[],
  executor: AuditFindingExecutor = db,
): Promise<DuplicateMember[]> {
  if (ids.length === 0) return [];
  const source = auditPages[column];
  // Titles and descriptions are the same whatever their case.
  const key =
    column === "contentHash"
      ? sql<string>`${source}`
      : sql<string>`lower(${source})`;
  const eligible = executor
    .select({
      id: auditPages.id,
      url: auditPages.url,
      text: sql<string>`${source}`.as("text"),
      key: key.as("key"),
      words: auditPages.wordCount,
      size: sql<number>`(count(*) over (partition by ${key}))::int`.as("size"),
    })
    .from(auditPages)
    .where(and(eq(auditPages.runId, runId), inArray(auditPages.id, ids)))
    .as("eligible");
  return executor
    .select()
    .from(eligible)
    .where(gt(eligible.size, 1))
    .orderBy(asc(eligible.key), asc(eligible.url));
}

/** The pages that link to something that answered with an error. */
export async function listBrokenLinks(
  runId: number,
  kept: number,
  executor: AuditFindingExecutor = db,
): Promise<
  {
    pageId: number;
    url: string;
    total: number;
    targets: { url: string; status: number; anchor: string }[];
  }[]
> {
  const from = alias(auditPages, "linking");
  const target = alias(auditPages, "target");
  return executor
    .select({
      pageId: auditLinks.fromPageId,
      url: from.url,
      total: count(),
      targets: sql<
        { url: string; status: number; anchor: string }[]
      >`to_jsonb((array_agg(jsonb_build_object('url', ${target.url}, 'status', ${target.statusCode}, 'anchor', ${auditLinks.anchor}) order by ${target.url}))[1:${sql.raw(String(kept))}])`,
    })
    .from(auditLinks)
    .innerJoin(target, eq(target.id, auditLinks.toPageId))
    .innerJoin(from, eq(from.id, auditLinks.fromPageId))
    .where(and(eq(auditLinks.runId, runId), gte(target.statusCode, 400)))
    .groupBy(auditLinks.fromPageId, from.url);
}

/** Every redirecting URL with the status of where it leads. */
export async function listRedirects(
  runId: number,
  executor: AuditFindingExecutor = db,
) {
  const target = alias(auditPages, "target");
  const rows = await executor
    .select({
      id: auditPages.id,
      url: auditPages.url,
      redirectTo: auditPages.redirectTo,
      statusCode: auditPages.statusCode,
      targetStatus: target.statusCode,
    })
    .from(auditPages)
    .leftJoin(
      target,
      and(eq(target.runId, runId), eq(target.url, auditPages.redirectTo)),
    )
    .where(and(eq(auditPages.runId, runId), isNotNull(auditPages.redirectTo)));
  return rows.map((row) => ({ ...row, redirectTo: row.redirectTo! }));
}

/** 2xx pages nothing links or redirects to, the start page aside. */
export async function listOrphans(
  runId: number,
  executor: AuditFindingExecutor = db,
) {
  const redirecting = alias(auditPages, "redirecting");
  return executor
    .select({
      id: auditPages.id,
      url: auditPages.url,
      source: auditPages.source,
    })
    .from(auditPages)
    .where(
      and(
        eq(auditPages.runId, runId),
        between(auditPages.statusCode, 200, 299),
        eq(auditPages.inboundInternalLinks, 0),
        ne(
          auditPages.id,
          sql`(select min(id) from ${auditPages} where run_id = ${runId})`,
        ),
        notExists(
          executor
            .select({ one: sql`1` })
            .from(redirecting)
            .where(
              and(
                eq(redirecting.runId, runId),
                eq(redirecting.redirectTo, auditPages.url),
              ),
            ),
        ),
      ),
    );
}

/* ── Comparing two runs, by check and URL ───────────────────────────────── */

/** A page the run got an answer from, as `wasReached` in the registry. */
const answered = (alias: string) =>
  sql.raw(
    `${alias}.status_code is not null and ${alias}.crawl_result not in ('error_network', 'rate_limited')`,
  );

/** Whether run `runId` got an answer from the URL `url` (an SQL text). */
const answeredIn = (runId: number, url: SQL) => sql`exists (
  select 1 from ${auditPages} as seen
  where seen.run_id = ${runId} and seen.url = ${url} and ${answered("seen")}
)`;

/** The checks whose finding on a page also depends on other pages. */
export type DependentChecks = {
  /** Its value lists the broken `targets` of the page. */
  link: string;
  /** On the first URL of a redirect path; its value lists the `hops`. */
  redirects: string[];
  /** Its value lists the `others` of the group, and maybe its `size`. */
  others: string[];
  /** For a group of duplicates: the column its members share. */
  columns: Record<string, "title" | "metaDescription" | "contentHash">;
};

/**
 * Whether run `runId` got an answer from every other page the finding
 * `alias` names in its value: the link targets, the other members of the
 * group, the hops after the first.
 */
function dependentsAnsweredIn(
  runId: number,
  alias: string,
  dependent: DependentChecks,
) {
  const finding = sql.raw(alias);
  return sql`case
    when ${finding}.check_id = ${dependent.link} then not exists (
      select 1
      from jsonb_array_elements(coalesce(${finding}.value->'targets', '[]'::jsonb)) as target(item)
      where not ${answeredIn(runId, sql`target.item->>'url'`)}
    )
    when ${finding}.check_id in ${dependent.redirects} then not exists (
      select 1
      from jsonb_array_elements(coalesce(${finding}.value->'hops', '[]'::jsonb))
        with ordinality as hop(item, n)
      where hop.n > 1 and not ${answeredIn(runId, sql`hop.item->>'url'`)}
    )
    when ${finding}.check_id in ${dependent.others} then not exists (
      select 1
      from jsonb_array_elements_text(coalesce(${finding}.value->'others', '[]'::jsonb)) as other(url)
      where not ${answeredIn(runId, sql`other.url`)}
    )
    else true
  end`;
}

/**
 * `onlyWhere`: for runs where either stopped early, a finding is neither new
 * nor open (null) unless the previous run got an answer from its page and
 * from every other page it depends on.
 */
export async function markNew(
  runId: number,
  previousRunId: number,
  executor: AuditFindingExecutor = db,
  options: { onlyWhere?: DependentChecks } = {},
): Promise<void> {
  const unseen = options.onlyWhere
    ? sql`current.audit_page_id is not null and not (
        ${answeredIn(previousRunId, sql`current.url`)}
        and ${dependentsAnsweredIn(previousRunId, "current", options.onlyWhere)}
      )`
    : sql`false`;
  /*
   * Structured data was not judged before the audit read it. A previous run
   * with no judged page has no findings of this kind to compare with: every
   * finding would look new. Those get no comparison (null) instead.
   */
  const [judged] = await executor
    .select({ pageId: auditPages.id })
    .from(auditPages)
    .where(
      and(
        eq(auditPages.runId, previousRunId),
        sql`${auditPages.structuredData} is not null`,
      ),
    )
    .limit(1);
  const structuredDataComparable = judged !== undefined;

  await executor.execute(sql`
    update ${auditFindings} as current set is_new = case
      when current.check_id in (${sql.join(
        STRUCTURED_DATA_ALL_CHECK_IDS.map((id) => sql`${id}`),
        sql`, `,
      )}) and not ${structuredDataComparable}::boolean then null
      when exists (
        select 1 from ${auditFindings} as previous
        where previous.run_id = ${previousRunId}
          and previous.check_id = current.check_id
          and previous.url = current.url
      ) then false
      when ${unseen} then null
      else true
    end
    where current.run_id = ${runId}
  `);
}

/** The value the members of a group of duplicates share. */
const GROUP_COLUMN = {
  title: (alias: string) => sql.raw(`lower(${alias}.title)`),
  metaDescription: (alias: string) =>
    sql.raw(`lower(${alias}.meta_description)`),
  contentHash: (alias: string) => sql.raw(`${alias}.content_hash`),
} as const;

/**
 * What the previous run had and this one does not. It counts as fixed only
 * when this run looked at the URL again and could have judged it, and, for a
 * check that depends on other pages, looked at those too: the link target of
 * a broken link, the other members of a group, the next hop of a redirect.
 */
export async function countGone(input: {
  runId: number;
  previousRunId: number;
  /** Whether findings about a whole run can be called gone. */
  runFindingsComparable: boolean;
  /** Checks this run did not make at all. */
  skippedChecks: string[];
  bodyChecks: string[];
  wholeDocumentChecks: string[];
  suspectedCheck: string;
  dependent: DependentChecks;
}): Promise<
  {
    checkId: string;
    severity: AuditFindingRow["severity"];
    fixed: boolean;
    total: number;
  }[]
> {
  const skipped =
    input.skippedChecks.length > 0
      ? sql`previous.check_id not in ${input.skippedChecks}`
      : sql`true`;
  const { dependent } = input;
  const ownValueChanged = Object.entries(dependent.columns).map(
    ([checkId, column]) => sql`when ${checkId} then exists (
      select 1 from ${auditPages} as before
      where before.id = previous.audit_page_id
        and ${GROUP_COLUMN[column]("before")} is distinct from ${GROUP_COLUMN[column]("page")}
    )`,
  );
  // Whether the other pages a finding depends on were looked at again.
  const dependentsSeen = sql`case
    when previous.check_id = ${dependent.link} then not exists (
      select 1
      from jsonb_array_elements(coalesce(previous.value->'targets', '[]'::jsonb)) as target(item)
      where exists (
          select 1 from ${auditLinks} as link
          where link.run_id = ${input.runId}
            and link.from_page_id = page.id
            and link.to_url = target.item->>'url'
        )
        and not ${answeredIn(input.runId, sql`target.item->>'url'`)}
    )
    when previous.check_id in ${dependent.redirects} then (
      page.crawl_result <> 'redirected' or exists (
        select 1 from ${auditPages} as hop
        where hop.run_id = ${input.runId} and hop.url = page.redirect_to
          and ${answered("hop")} and hop.crawl_result <> 'redirected'
      )
    )
    when previous.check_id in ${dependent.others} then (
      ${
        ownValueChanged.length > 0
          ? sql`(case previous.check_id ${sql.join(ownValueChanged, sql` `)} else false end)`
          : sql`false`
      }
      or (
        coalesce((previous.value->>'size')::int, 0)
          <= jsonb_array_length(coalesce(previous.value->'others', '[]'::jsonb)) + 1
        and not exists (
          select 1
          from jsonb_array_elements_text(coalesce(previous.value->'others', '[]'::jsonb)) as other(url)
          where not ${answeredIn(input.runId, sql`other.url`)}
        )
      )
    )
    else true
  end`;
  const rows = await db.execute<{
    checkId: string;
    severity: AuditFindingRow["severity"];
    fixed: boolean;
    total: number;
  }>(sql`
    select previous.check_id as "checkId",
      previous.severity as severity,
      case when previous.audit_page_id is null
        then ${input.runFindingsComparable}::boolean
        else ${skipped} and exists (
          select 1 from ${auditPages} as page
          where page.run_id = ${input.runId} and page.url = previous.url
            and page.crawl_result in ('fetched', 'redirected', 'error_http', 'non_html')
            and not (page.html_truncated is true
              and previous.check_id in ${input.wholeDocumentChecks})
            and not (previous.check_id in ${input.bodyChecks} and exists (
              select 1 from ${auditFindings} as suspected
              where suspected.run_id = ${input.runId}
                and suspected.check_id = ${input.suspectedCheck}
                and suspected.url = page.url
            ))
            and ${dependentsSeen}
        )
      end as fixed,
      count(*)::int as total
    from ${auditFindings} as previous
    where previous.run_id = ${input.previousRunId}
      and not exists (
        select 1 from ${auditFindings} as current
        where current.run_id = ${input.runId}
          and current.check_id = previous.check_id
          and current.url = previous.url
      )
    group by 1, 2, 3
  `);
  return [...rows];
}

export async function countByCheck(runId: number) {
  return db
    .select({
      checkId: auditFindings.checkId,
      severity: auditFindings.severity,
      isNew: auditFindings.isNew,
      total: count(),
    })
    .from(auditFindings)
    .where(eq(auditFindings.runId, runId))
    .groupBy(
      auditFindings.checkId,
      auditFindings.severity,
      auditFindings.isNew,
    );
}

/* ── Reading them ───────────────────────────────────────────────────────── */

/**
 * The checks whose finding the nightly check of a page can overtake: it got a
 * 2xx after the run had ended.
 */
const answeredSince = (checks: string[], finishedAt: Date) => sql<boolean>`(
  ${auditFindings.checkId} in ${checks}
  and ${pages.lastStatusCheckAt} > ${finishedAt.toISOString()}::timestamp
  and ${pages.statusCode} between 200 and 299
) is true`;

/** One row per check, with the clicks of the pages it was found on. */
export async function summarizeByCheck(input: {
  runId: number;
  projectId: number;
  clicksSince: string;
}) {
  const clicks = clicksByPage(input.projectId, input.clicksSince);
  return db
    .select({
      checkId: auditFindings.checkId,
      severity: auditFindings.severity,
      count: count(),
      new: sql<number>`(count(*) filter (where ${auditFindings.isNew}))::int`,
      open: sql<number>`(count(*) filter (where not ${auditFindings.isNew}))::int`,
      // Null while no affected page is known to Search Console.
      clicks: sql<number | null>`(sum(${clicks.clicks}))::int`,
    })
    .from(auditFindings)
    .leftJoin(auditPages, eq(auditPages.id, auditFindings.auditPageId))
    .leftJoin(clicks, eq(clicks.pageId, auditPages.pageId))
    .where(eq(auditFindings.runId, input.runId))
    .groupBy(auditFindings.checkId, auditFindings.severity);
}

export type FindingFilter = {
  runId: number;
  checkIds?: string[];
  severity?: AuditFindingRow["severity"];
  change?: "new" | "open";
};

function matching(filter: FindingFilter) {
  return and(
    eq(auditFindings.runId, filter.runId),
    filter.checkIds
      ? inArray(auditFindings.checkId, filter.checkIds)
      : undefined,
    filter.severity ? eq(auditFindings.severity, filter.severity) : undefined,
    filter.change
      ? eq(auditFindings.isNew, filter.change === "new")
      : undefined,
  );
}

/** Findings with their project page, ordered by check and then as asked. */
export async function list(
  input: FindingFilter & {
    projectId: number;
    clicksSince: string;
    finishedAt: Date;
    overtakable: string[];
    sort: "url" | "clicks";
    offset?: number;
    limit: number;
  },
) {
  const clicks = clicksByPage(input.projectId, input.clicksSince);
  return db
    .select({
      checkId: auditFindings.checkId,
      severity: auditFindings.severity,
      url: auditFindings.url,
      value: auditFindings.value,
      isNew: auditFindings.isNew,
      pageCuid: pages.cuid,
      pageUrl: pages.url,
      clicks: clicks.clicks,
      answeredSince: answeredSince(input.overtakable, input.finishedAt),
      checkedAt: pages.lastStatusCheckAt,
      checkedStatus: pages.statusCode,
    })
    .from(auditFindings)
    .leftJoin(auditPages, eq(auditPages.id, auditFindings.auditPageId))
    .leftJoin(pages, eq(pages.id, auditPages.pageId))
    .leftJoin(clicks, eq(clicks.pageId, auditPages.pageId))
    .where(matching(input))
    .orderBy(
      asc(auditFindings.checkId),
      ...(input.sort === "clicks"
        ? [sql`${clicks.clicks} desc nulls last`]
        : []),
      asc(auditFindings.url),
    )
    .limit(input.limit)
    .offset(input.offset ?? 0);
}

export async function countMatching(filter: FindingFilter): Promise<number> {
  const rows = await db
    .select({ total: count() })
    .from(auditFindings)
    .where(matching(filter));
  return rows[0]?.total ?? 0;
}

/** The checks each of these audit pages failed. */
export async function listChecksByPages(runId: number, pageIds: number[]) {
  if (pageIds.length === 0) return [];
  return db
    .select({
      auditPageId: auditFindings.auditPageId,
      checkId: auditFindings.checkId,
      severity: auditFindings.severity,
      value: auditFindings.value,
    })
    .from(auditFindings)
    .where(
      and(
        eq(auditFindings.runId, runId),
        inArray(auditFindings.auditPageId, pageIds),
      ),
    )
    .orderBy(asc(auditFindings.checkId));
}

/** Findings of one severity the nightly check has not overtaken. */
export async function countOpen(input: {
  runId: number;
  severity: AuditFindingRow["severity"];
  finishedAt: Date;
  overtakable: string[];
}): Promise<number> {
  const rows = await db
    .select({ total: count() })
    .from(auditFindings)
    .leftJoin(auditPages, eq(auditPages.id, auditFindings.auditPageId))
    .leftJoin(pages, eq(pages.id, auditPages.pageId))
    .where(
      and(
        matching(input),
        sql`not ${answeredSince(input.overtakable, input.finishedAt)}`,
      ),
    );
  return rows[0]?.total ?? 0;
}

/** Removes up to `size` findings of a run and says how many that were. */
export async function removeBatch(
  runId: number,
  size: number,
): Promise<number> {
  const removed = await db.execute(sql`
    delete from ${auditFindings} where id in (
      select id from ${auditFindings} where run_id = ${runId} limit ${size}
    )
    returning 1
  `);
  return removed.length;
}

/* ── OnPage events ──────────────────────────────────────────────────────── */

export type NewFindingsRow = {
  runCuid: string;
  finishedMs: number;
  critical: number;
  warning: number;
  info: number;
};

/**
 * Finished runs since `since` that have findings which the run before did not
 * (`is_new`, set against the previous evaluated run by check and URL), counted
 * by severity. A run without a predecessor has no `is_new` and gives no row.
 */
export async function listNewFindingCounts(
  projectId: number,
  since: Date,
): Promise<NewFindingsRow[]> {
  const rows = await db.execute<{
    run_cuid: string;
    finished_ms: number;
    critical: number;
    warning: number;
    info: number;
  }>(sql`
    select r.cuid as run_cuid,
      (extract(epoch from r.finished_at) * 1000)::float8 as finished_ms,
      count(*) filter (where f.severity = 'critical') as critical,
      count(*) filter (where f.severity = 'warning') as warning,
      count(*) filter (where f.severity = 'info') as info
    from audit_runs r
    join audit_findings f on f.run_id = r.id and f.is_new
    where r.project_id = ${projectId}
      and r.status = 'completed'
      and r.finished_at >= ${since.toISOString()}::timestamp
      and f.check_id not in (${sql.join(
        STRUCTURED_DATA_ALL_CHECK_IDS.map((id) => sql`${id}`),
        sql`, `,
      )})
    group by r.id, r.cuid, r.finished_at
    order by r.finished_at
  `);

  return rows.map((row) => ({
    runCuid: row.run_cuid,
    finishedMs: Number(row.finished_ms),
    critical: Number(row.critical),
    warning: Number(row.warning),
    info: Number(row.info),
  }));
}

const STRUCTURED_DATA_ERROR_IDS = Object.values(STRUCTURED_DATA_CHECK_IDS).map(
  (ids) => ids.errors,
);
const STRUCTURED_DATA_ALL_CHECK_IDS = Object.values(
  STRUCTURED_DATA_CHECK_IDS,
).flatMap((ids) => (ids.warnings ? [ids.errors, ids.warnings] : [ids.errors]));

export type NewStructuredDataRow = {
  runCuid: string;
  finishedMs: number;
  checkId: string;
  pages: number;
};

/**
 * Per finished run since `since` and error check of the structured data, the
 * pages that are newly affected (`is_new`). Notes (info checks) are left out.
 */
export async function listNewStructuredDataCounts(
  projectId: number,
  since: Date,
): Promise<NewStructuredDataRow[]> {
  const rows = await db.execute<{
    run_cuid: string;
    finished_ms: number;
    check_id: string;
    pages: number;
  }>(sql`
    select r.cuid as run_cuid,
      (extract(epoch from r.finished_at) * 1000)::float8 as finished_ms,
      f.check_id as check_id,
      count(*) as pages
    from audit_runs r
    join audit_findings f on f.run_id = r.id and f.is_new
    where r.project_id = ${projectId}
      and r.status = 'completed'
      and r.finished_at >= ${since.toISOString()}::timestamp
      and f.check_id in (${sql.join(
        STRUCTURED_DATA_ERROR_IDS.map((id) => sql`${id}`),
        sql`, `,
      )})
    group by r.id, r.cuid, r.finished_at, f.check_id
    order by r.finished_at, f.check_id
  `);

  return rows.map((row) => ({
    runCuid: row.run_cuid,
    finishedMs: Number(row.finished_ms),
    checkId: row.check_id,
    pages: Number(row.pages),
  }));
}

/** The (URL, check, value) findings a run recorded for the given URLs and checks. */
export async function listByRunUrlsAndChecks(
  runId: number,
  urls: string[],
  checkIds: string[],
): Promise<{ url: string; checkId: string; value: Record<string, unknown> }[]> {
  if (urls.length === 0 || checkIds.length === 0) return [];

  return db
    .select({
      url: auditFindings.url,
      checkId: auditFindings.checkId,
      value: auditFindings.value,
    })
    .from(auditFindings)
    .where(
      and(
        eq(auditFindings.runId, runId),
        inArray(auditFindings.url, urls),
        inArray(auditFindings.checkId, checkIds),
      ),
    );
}
