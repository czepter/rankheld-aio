import {
  and,
  asc,
  between,
  count,
  desc,
  eq,
  exists,
  getTableColumns,
  gt,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  max,
  ne,
  notExists,
  or,
  sql,
  type SQL,
} from "drizzle-orm";

import { alias, type PgColumn } from "drizzle-orm/pg-core";

import { db } from "#server/db";
import { sqlList } from "#server/repositories/sql-list";
import {
  auditLinks,
  auditPages,
  gscDailyPage,
  pages,
  projectGscProperties,
} from "#server/db/schema.postgres";

import * as frontierRepo from "./audit-frontier.repo";
import * as linkRepo from "./audit-link.repo";

export type AuditPageRow = typeof auditPages.$inferSelect;
export type NewAuditPage = typeof auditPages.$inferInsert;

/**
 * Stores one fetched URL with everything that follows from it, in one
 * transaction: after a restart a URL is either done or still to do.
 */
export async function record(input: {
  page: NewAuditPage;
  links: Omit<linkRepo.NewAuditLink, "runId" | "fromPageId">[];
  discovered: frontierRepo.NewAuditFrontierRow[];
  room: number;
  frontierId: number | null;
}): Promise<{ inserted: boolean; added: number; overflow: string[] }> {
  const { page, links, discovered, room, frontierId } = input;
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(auditPages)
      .values(page)
      .onConflictDoNothing()
      .returning({ id: auditPages.id });
    const id = inserted[0]?.id;
    if (id !== undefined) {
      await linkRepo.insertMany(
        links.map((link) => ({ ...link, runId: page.runId, fromPageId: id })),
        tx,
      );
    }
    const result = await frontierRepo.addUpTo(page.runId, discovered, room, tx);
    if (frontierId !== null) {
      await frontierRepo.setState(frontierId, "done", tx);
    }
    return { ...result, inserted: id !== undefined };
  });
}

/** In crawl order, or newest first; `cursor` is the last id already read. */
export async function listByRun(
  runId: number,
  options: { cursor?: number; limit: number; order?: "asc" | "desc" },
  executor: Pick<typeof db, "select"> = db,
): Promise<AuditPageRow[]> {
  const newest = options.order === "desc";
  const after = newest ? lt : gt;
  return executor
    .select()
    .from(auditPages)
    .where(
      and(
        eq(auditPages.runId, runId),
        options.cursor ? after(auditPages.id, options.cursor) : undefined,
      ),
    )
    .orderBy(newest ? desc(auditPages.id) : asc(auditPages.id))
    .limit(options.limit);
}

/** Search Console clicks per project page since a day (`YYYY-MM-DD`). */
export function clicksByPage(projectId: number, since: string) {
  return db
    .select({
      pageId: gscDailyPage.pageId,
      clicks: sql<number>`(sum(${gscDailyPage.clicks}))::int`.as("clicks"),
    })
    .from(gscDailyPage)
    .innerJoin(
      projectGscProperties,
      eq(projectGscProperties.id, gscDailyPage.projectGscPropertyId),
    )
    .where(
      and(
        eq(projectGscProperties.projectId, projectId),
        gte(gscDailyPage.date, since),
        isNotNull(gscDailyPage.pageId),
      ),
    )
    .groupBy(gscDailyPage.pageId)
    .as("page_clicks");
}

export type AuditPageFilters = {
  /** Part of the URL or the title. */
  q?: string;
  statusClass?: number;
  result?: AuditPageRow["crawlResult"];
  missingAlt?: boolean;
  wordsAtLeast?: number;
  wordsAtMost?: number;
  slowerThanMs?: number;
  noindex?: boolean;
  missingTitle?: boolean;
  missingDescription?: boolean;
  orphan?: boolean;
  /** Pages at this click depth, or at least this deep when `depthOrMore`. */
  depth?: { at: number; orMore: boolean };
  /** Fetched 2xx pages that no sitemap lists. */
  notInSitemap?: boolean;
  ids?: number[];
  /** Shows no page at all: a filter the run cannot answer. */
  none?: boolean;
};

/* The sets the profile counts and the page list filters show, written once. */

/** Fetched and answered 2xx. */
const FETCHED_2XX = and(
  eq(auditPages.crawlResult, "fetched"),
  between(auditPages.statusCode, 200, 299),
);
/** What the content checks are about: fetched, 2xx, and read (`wordCount`). */
const CONTENT = and(FETCHED_2XX, isNotNull(auditPages.wordCount));
const ANSWERED_2XX = between(auditPages.statusCode, 200, 299);
/** Like the checks: an empty title is missing, a blank one is not. */
const isMissing = (column: PgColumn) =>
  and(CONTENT, or(isNull(column), eq(column, "")));
const MISSING_TITLE = isMissing(auditPages.title);
const MISSING_DESCRIPTION = isMissing(auditPages.metaDescription);
const SLOW = (slowMs: number) =>
  and(ANSWERED_2XX, gt(auditPages.responseTimeMs, slowMs));

/**
 * Nothing links here, and no redirect leads here either. Bound to the run by
 * literals (not correlated) so that Postgres plans it as a plain filter.
 */
function orphanOf(runId: number) {
  const redirecting = alias(auditPages, "redirecting");
  return and(
    FETCHED_2XX,
    eq(auditPages.inboundInternalLinks, 0),
    ne(
      auditPages.id,
      sql`(select min(id) from ${auditPages} where run_id = ${runId})`,
    ),
    notExists(
      db
        .select({ one: sql`1` })
        .from(redirecting)
        .where(
          and(
            eq(redirecting.runId, runId),
            eq(redirecting.redirectTo, auditPages.url),
          ),
        ),
    ),
  );
}

/** Whether the run read a sitemap: one of its pages is listed in one. */
function sitemapReadIn(runId: number) {
  const listed = alias(auditPages, "listed");
  return exists(
    db
      .select({ one: sql`1` })
      .from(listed)
      .where(and(eq(listed.runId, runId), eq(listed.inSitemap, true))),
  );
}

const IN_SITEMAP = and(FETCHED_2XX, eq(auditPages.inSitemap, true));
const atDepth = (depth: { at: number; orMore: boolean }) =>
  depth.orMore
    ? gte(auditPages.clickDepth, depth.at)
    : eq(auditPages.clickDepth, depth.at);

export const AUDIT_PAGE_SORTS = [
  "crawl",
  "url",
  "status",
  "title",
  "h1",
  "words",
  "images",
  "missingAlt",
  "responseTime",
  "clicks",
] as const;
export type AuditPageSort = (typeof AUDIT_PAGE_SORTS)[number];

function matching(runId: number, filters: AuditPageFilters) {
  const like = filters.q ? `%${filters.q.replace(/[\\%_]/g, "\\$&")}%` : null;
  return and(
    eq(auditPages.runId, runId),
    like
      ? or(ilike(auditPages.url, like), ilike(auditPages.title, like))
      : undefined,
    filters.statusClass
      ? and(
          gte(auditPages.statusCode, filters.statusClass * 100),
          lte(auditPages.statusCode, filters.statusClass * 100 + 99),
        )
      : undefined,
    filters.result ? eq(auditPages.crawlResult, filters.result) : undefined,
    filters.missingAlt ? gt(auditPages.imagesMissingAlt, 0) : undefined,
    filters.wordsAtLeast !== undefined
      ? gte(auditPages.wordCount, filters.wordsAtLeast)
      : undefined,
    filters.wordsAtMost !== undefined
      ? lte(auditPages.wordCount, filters.wordsAtMost)
      : undefined,
    filters.slowerThanMs !== undefined ? SLOW(filters.slowerThanMs) : undefined,
    filters.noindex ? eq(auditPages.noindex, true) : undefined,
    filters.missingTitle ? MISSING_TITLE : undefined,
    filters.missingDescription ? MISSING_DESCRIPTION : undefined,
    filters.orphan ? orphanOf(runId) : undefined,
    filters.depth ? atDepth(filters.depth) : undefined,
    filters.notInSitemap
      ? and(FETCHED_2XX, eq(auditPages.inSitemap, false), sitemapReadIn(runId))
      : undefined,
    filters.none ? sql`false` : undefined,
    filters.ids ? inArray(auditPages.id, filters.ids) : undefined,
  );
}

export type AuditPageProfile = {
  thin: number;
  missingAlt: number;
  noindex: number;
  missingTitle: number;
  missingDescription: number;
  under200: number;
  under500: number;
  under1000: number;
  atLeast1000: number;
  slow: number;
  avgBytes: number | null;
  d0: number;
  d1: number;
  d2: number;
  d3: number;
  d4: number;
  d5plus: number;
  /** `null` when the run does not know every link. */
  orphans: number | null;
  inSitemap: number;
  sitemapCompared: number;
};

/**
 * Every count of a run's profile in one pass. The sets are those of the page
 * filters, so a filtered list shows exactly the pages counted here.
 */
export async function profileOf(
  runId: number,
  limits: {
    thinWords: number;
    slowMs: number;
    /** Click depth from which pages count as the deepest bucket. */
    deepFrom: number;
    /** Count orphans; false for a run that does not know every link. */
    orphans: boolean;
  },
): Promise<AuditPageProfile> {
  const n = (condition: SQL | undefined) =>
    sql<number>`(count(*) filter (where ${condition}))::int`;
  const depthCount = (at: number, orMore = false) => n(atDepth({ at, orMore }));
  const rows = await db
    .select({
      thin: n(lte(auditPages.wordCount, limits.thinWords - 1)),
      missingAlt: n(gt(auditPages.imagesMissingAlt, 0)),
      noindex: n(eq(auditPages.noindex, true)),
      missingTitle: n(MISSING_TITLE),
      missingDescription: n(MISSING_DESCRIPTION),
      under200: n(and(ANSWERED_2XX, lt(auditPages.responseTimeMs, 200))),
      under500: n(
        and(
          ANSWERED_2XX,
          gte(auditPages.responseTimeMs, 200),
          lt(auditPages.responseTimeMs, 500),
        ),
      ),
      under1000: n(
        and(
          ANSWERED_2XX,
          gte(auditPages.responseTimeMs, 500),
          lt(auditPages.responseTimeMs, 1_000),
        ),
      ),
      atLeast1000: n(and(ANSWERED_2XX, gte(auditPages.responseTimeMs, 1_000))),
      slow: n(SLOW(limits.slowMs)),
      avgBytes: sql<
        number | null
      >`(round(avg(${auditPages.contentBytes}) filter (where ${FETCHED_2XX})))::int`,
      d0: depthCount(0),
      d1: depthCount(1),
      d2: depthCount(2),
      d3: depthCount(3),
      d4: depthCount(4),
      d5plus: depthCount(limits.deepFrom, true),
      inSitemap: n(IN_SITEMAP),
      sitemapCompared: sql<number>`(case when count(*) filter (where ${auditPages.inSitemap}) > 0 then count(*) filter (where ${FETCHED_2XX}) else 0 end)::int`,
    })
    .from(auditPages)
    .where(eq(auditPages.runId, runId));
  const orphans = limits.orphans
    ? await countMatching(runId, { orphan: true })
    : null;
  return { ...rows[0]!, orphans };
}

/**
 * Pages of a run with their project page and its clicks. In crawl order the
 * cursor is the last id read (`after`); in any other order rows are skipped.
 */
export async function search(input: {
  runId: number;
  projectId: number;
  clicksSince: string;
  filters?: AuditPageFilters;
  sort?: AuditPageSort;
  direction?: "asc" | "desc";
  after?: number;
  offset?: number;
  limit: number;
}) {
  const { sort = "crawl", direction = "asc" } = input;
  const clicks = clicksByPage(input.projectId, input.clicksSince);
  const column = {
    crawl: auditPages.id,
    url: auditPages.url,
    status: auditPages.statusCode,
    title: auditPages.title,
    h1: auditPages.h1Count,
    words: auditPages.wordCount,
    images: auditPages.imageCount,
    missingAlt: auditPages.imagesMissingAlt,
    responseTime: auditPages.responseTimeMs,
    clicks: clicks.clicks,
  }[sort];
  const ordered =
    direction === "asc"
      ? sql`${column} asc nulls last`
      : sql`${column} desc nulls last`;
  const past = direction === "asc" ? gt : lt;

  return db
    .select({
      ...getTableColumns(auditPages),
      pageCuid: pages.cuid,
      clicks: clicks.clicks,
    })
    .from(auditPages)
    .leftJoin(pages, eq(pages.id, auditPages.pageId))
    .leftJoin(clicks, eq(clicks.pageId, auditPages.pageId))
    .where(
      and(
        matching(input.runId, input.filters ?? {}),
        input.after ? past(auditPages.id, input.after) : undefined,
      ),
    )
    .orderBy(ordered, asc(auditPages.id))
    .limit(input.limit)
    .offset(input.offset ?? 0);
}

export async function countMatching(
  runId: number,
  filters: AuditPageFilters = {},
): Promise<number> {
  const rows = await db
    .select({ total: count() })
    .from(auditPages)
    .where(matching(runId, filters));
  return rows[0]?.total ?? 0;
}

/** Newest first. */
export async function listLatest(
  runId: number,
  limit: number,
): Promise<Pick<AuditPageRow, "url" | "crawlResult" | "statusCode">[]> {
  return db
    .select({
      url: auditPages.url,
      crawlResult: auditPages.crawlResult,
      statusCode: auditPages.statusCode,
    })
    .from(auditPages)
    .where(eq(auditPages.runId, runId))
    .orderBy(desc(auditPages.id))
    .limit(limit);
}

export async function countByResult(
  runId: number,
): Promise<{ crawlResult: AuditPageRow["crawlResult"]; total: number }[]> {
  return db
    .select({ crawlResult: auditPages.crawlResult, total: count() })
    .from(auditPages)
    .where(eq(auditPages.runId, runId))
    .groupBy(auditPages.crawlResult);
}

export async function countByStatusClass(
  runId: number,
): Promise<{ statusClass: number | null; total: number }[]> {
  const statusClass = sql<number | null>`${auditPages.statusCode} / 100`;
  return db
    .select({ statusClass, total: count() })
    .from(auditPages)
    .where(eq(auditPages.runId, runId))
    .groupBy(statusClass);
}

export async function maxClickDepth(runId: number): Promise<number | null> {
  const rows = await db
    .select({ depth: max(auditPages.clickDepth) })
    .from(auditPages)
    .where(eq(auditPages.runId, runId));
  return rows[0]?.depth ?? null;
}

/** Over the 2xx responses of a run. */
export async function averageResponseTime(
  runId: number,
): Promise<number | null> {
  const rows = await db
    .select({
      ms: sql<number | null>`(avg(${auditPages.responseTimeMs}))::int`,
    })
    .from(auditPages)
    .where(
      and(
        eq(auditPages.runId, runId),
        sql`${auditPages.statusCode} between 200 and 299`,
      ),
    );
  return rows[0]?.ms ?? null;
}

/** Every id of a run in ascending order. */
export async function listIds(runId: number): Promise<number[]> {
  const rows = await db
    .select({ id: auditPages.id })
    .from(auditPages)
    .where(eq(auditPages.runId, runId))
    .orderBy(asc(auditPages.id));
  return rows.map((row) => row.id);
}

/** Points audit pages at the project's page of the same URL. */
export async function linkToProjectPages(
  runId: number,
  projectId: number,
): Promise<void> {
  await db.execute(sql`
    update ${auditPages} set page_id = ${pages.id}
    from ${pages}
    where ${auditPages.runId} = ${runId}
      and ${pages.projectId} = ${projectId}
      and ${pages.url} = ${auditPages.url}
  `);
}

/** The first page of a run is its start page. */
export async function setStartDepth(runId: number): Promise<void> {
  await db.execute(sql`
    update ${auditPages}
    set click_depth = case when id = (
      select min(id) from ${auditPages} where run_id = ${runId}
    ) then 0 end
    where run_id = ${runId}
  `);
}

/** A redirect adds no click: its target is as far away as itself. */
export async function spreadDepthOverRedirects(
  runId: number,
  depth: number,
): Promise<number> {
  const updated = await db.execute(sql`
    update ${auditPages} as target set click_depth = ${depth}
    from ${auditPages} as source
    where source.run_id = ${runId} and source.click_depth = ${depth}
      and source.redirect_to is not null
      and target.run_id = ${runId} and target.url = source.redirect_to
      and (target.click_depth is null or target.click_depth > ${depth})
    returning 1
  `);
  return updated.length;
}

/** Gives every page linked from depth `depth` and not yet reached the next one. */
export async function spreadDepthOverLinks(
  runId: number,
  depth: number,
): Promise<number> {
  // Starts from the pages at this depth. Asked the other way round ("is this
  // page linked from one of them?") the planner walks the links of every page
  // not yet reached, which took 17 s on a run of 10,000 pages.
  const updated = await db.execute(sql`
    with reached as materialized (
      select distinct link.to_page_id as id
      from ${auditPages} as source
      join ${auditLinks} as link on link.from_page_id = source.id
      where source.run_id = ${runId} and source.click_depth = ${depth}
        and link.to_page_id is not null
    )
    update ${auditPages} set click_depth = ${depth + 1}
    from reached
    where ${auditPages.id} = reached.id and ${auditPages.clickDepth} is null
    returning 1
  `);
  return updated.length;
}

/** Links from other pages; a page linking to itself does not count. */
export async function setInboundCounts(runId: number): Promise<void> {
  await db.execute(sql`
    update ${auditPages} set inbound_internal_links = inbound.total
    from (
      select to_page_id, count(*)::int as total
      from ${auditLinks}
      where run_id = ${runId} and to_page_id is not null
        and to_page_id <> from_page_id
      group by to_page_id
    ) as inbound
    where ${auditPages.id} = inbound.to_page_id
  `);
}

/** Removes up to `size` pages of a run and says how many that were. */
export async function removeBatch(
  runId: number,
  size: number,
): Promise<number> {
  const removed = await db.execute(sql`
    delete from ${auditPages} where id in (
      select id from ${auditPages} where run_id = ${runId} limit ${size}
    )
    returning 1
  `);
  return removed.length;
}

/* ── Recommendations (Maßnahmen) ─────────────────────────────────────────── */

export type RecommendationAuditPageRow = {
  id: number;
  url: string;
  crawlResult: string;
  statusCode: number | null;
  title: string | null;
  h1Texts: string[] | null;
  wordCount: number | null;
};

/** What a run read of the given URLs. */
export async function listForRecommendations(
  runId: number,
  urls: string[],
): Promise<RecommendationAuditPageRow[]> {
  if (urls.length === 0) return [];

  return db
    .select({
      id: auditPages.id,
      url: auditPages.url,
      crawlResult: auditPages.crawlResult,
      statusCode: auditPages.statusCode,
      title: auditPages.title,
      h1Texts: auditPages.h1Texts,
      wordCount: auditPages.wordCount,
    })
    .from(auditPages)
    .where(and(eq(auditPages.runId, runId), inArray(auditPages.url, urls)));
}

/**
 * Median number of distinct internal pages linking to a fetched content page
 * of the run (a page does not count for itself).
 */
export async function medianDistinctInbound(runId: number): Promise<number> {
  const rows = (await db.execute(sql`
    WITH counts AS (
      SELECT
        ap.id,
        COUNT(DISTINCT l.from_page_id) FILTER (WHERE l.from_page_id <> ap.id) AS n
      FROM audit_pages ap
      LEFT JOIN audit_links l ON l.run_id = ap.run_id AND l.to_page_id = ap.id
      WHERE ap.run_id = ${runId}
        AND ap.crawl_result = 'fetched'
        AND ap.status_code >= 200 AND ap.status_code < 300
      GROUP BY ap.id
    )
    SELECT COALESCE(percentile_cont(0.5) WITHIN GROUP (ORDER BY n), 0)::float AS median
    FROM counts
  `)) as unknown as { median: number }[];

  return rows[0]?.median ?? 0;
}

/**
 * For each target page, up to 3 fetched content pages of the run whose title
 * or H1 contains one of its tokens (as a word) and that do not link to it.
 * All targets in one statement.
 */
export async function suggestLinkSources(
  runId: number,
  targets: { id: number; tokens: string[] }[],
): Promise<{ targetId: number; url: string }[]> {
  const withTokens = targets.filter((target) => target.tokens.length > 0);
  if (withTokens.length === 0) return [];

  const payload = JSON.stringify(withTokens);
  const rows = await db.execute(sql`
    WITH t AS (
      SELECT * FROM jsonb_to_recordset(${payload}::jsonb) AS x(id bigint, tokens jsonb)
    )
    SELECT t.id::int AS "targetId", s.url
    FROM t
    CROSS JOIN LATERAL (
      SELECT ap.url
      FROM audit_pages ap
      WHERE ap.run_id = ${runId}
        AND ap.id <> t.id
        AND ap.crawl_result = 'fetched'
        AND ap.status_code >= 200 AND ap.status_code < 300
        AND COALESCE(ap.noindex, false) = false
        AND NOT EXISTS (
          SELECT 1 FROM audit_links l
          WHERE l.from_page_id = ap.id AND l.to_page_id = t.id
        )
        AND EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(t.tokens) AS tok(value)
          WHERE lower(COALESCE(ap.title, '') || ' ' || COALESCE(ap.h1_texts::text, ''))
            ~ ('\\y' || tok.value || '\\y')
        )
      ORDER BY ap.inbound_internal_links DESC, ap.url ASC
      LIMIT 3
    ) s
  `);

  return rows as unknown as { targetId: number; url: string }[];
}

/** A page of a run that a Lighthouse measurement may stand for. */
export type LighthouseCandidate = {
  id: number;
  url: string;
};

const MEASURABLE = sql`${auditPages.crawlResult} = 'fetched'
  and ${auditPages.statusCode} between 200 and 299
  and coalesce(${auditPages.noindex}, false) = false`;

/**
 * The page a run started at, when it can be measured; otherwise the
 * measurable page closest to it.
 */
export async function findLighthouseStart(
  runId: number,
): Promise<LighthouseCandidate | null> {
  const rows = await db
    .select({ id: auditPages.id, url: auditPages.url })
    .from(auditPages)
    .where(and(eq(auditPages.runId, runId), MEASURABLE))
    .orderBy(
      sql`(${auditPages.source} = 'start') desc`,
      sql`${auditPages.clickDepth} asc nulls last`,
      asc(auditPages.id),
    )
    .limit(1);
  return rows[0] ?? null;
}

export type LighthousePatternPage = LighthouseCandidate & {
  /** `/blog/*` */
  pattern: string;
  /** Crawled pages under the pattern, measurable or not. */
  pages: number;
};

/**
 * The patterns of a run, a pattern being the first path segment, most crawled
 * pages first, each with the page that stands for it: the measurable page with
 * the most clicks since `clicksSince`, else the one the fewest links away from
 * the start, else the shortest URL. `exceptId` (the start page) stands for
 * nothing else. Pages without a path segment belong to no pattern, nor do
 * files at the root (`/index.html`, `/sitemap.xml`): a name with a dot is not
 * a section.
 */
export async function listLighthousePatterns(input: {
  runId: number;
  projectId: number;
  clicksSince: string;
  exceptId: number | null;
  limit: number;
}): Promise<LighthousePatternPage[]> {
  const rows = await db.execute<{
    id: string;
    url: string;
    pattern: string;
    pages: number;
  }>(sql`
    with seg as (
      select ${auditPages.id} as id, ${auditPages.url} as url,
        ${auditPages.pageId} as page_id,
        ${auditPages.clickDepth} as click_depth,
        (${MEASURABLE}) as measurable,
        substring(${auditPages.url} from '^[a-zA-Z][a-zA-Z0-9+.-]*://[^/?#]*(/[^/?#.]+)(?:[/?#]|$)') as segment
      from ${auditPages}
      where ${auditPages.runId} = ${input.runId}
    ),
    counts as (
      select segment, count(*)::int as pages
      from seg where segment is not null group by segment
    ),
    clicks as (
      select ${gscDailyPage.pageId} as page_id, sum(${gscDailyPage.clicks})::int as clicks
      from ${gscDailyPage}
      join ${projectGscProperties}
        on ${projectGscProperties.id} = ${gscDailyPage.projectGscPropertyId}
      where ${projectGscProperties.projectId} = ${input.projectId}
        and ${gscDailyPage.date} >= ${input.clicksSince}
        and ${gscDailyPage.pageId} is not null
      group by ${gscDailyPage.pageId}
    ),
    best as (
      select distinct on (seg.segment) seg.id, seg.url, seg.segment
      from seg left join clicks on clicks.page_id = seg.page_id
      where seg.segment is not null and seg.measurable
        ${input.exceptId === null ? sql`` : sql`and seg.id <> ${input.exceptId}`}
      order by seg.segment, coalesce(clicks.clicks, 0) desc,
        seg.click_depth asc nulls last, length(seg.url) asc, seg.id asc
    )
    select best.id, best.url, best.segment || '/*' as pattern, counts.pages
    from best join counts using (segment)
    order by counts.pages desc, best.segment asc
    limit ${input.limit}
  `);
  return rows.map((row) => ({
    id: Number(row.id),
    url: row.url,
    pattern: row.pattern,
    pages: Number(row.pages),
  }));
}

export async function findByRunAndUrl(
  runId: number,
  url: string,
): Promise<AuditPageRow | null> {
  const [row] = await db
    .select()
    .from(auditPages)
    .where(and(eq(auditPages.runId, runId), eq(auditPages.url, url)))
    .limit(1);
  return row ?? null;
}

/** The pages of a run that redirect to one of the given URLs. */
export async function redirectSources(
  runId: number,
  targetUrls: string[],
): Promise<Array<{ url: string; redirectTo: string }>> {
  if (targetUrls.length === 0) return [];

  return (await db.execute(sql`
    SELECT url, redirect_to AS "redirectTo"
    FROM audit_pages
    WHERE run_id = ${runId}
      AND redirect_to IN (${sqlList(targetUrls)})
      AND url <> redirect_to
    ORDER BY url
  `)) as unknown as Array<{ url: string; redirectTo: string }>;
}
