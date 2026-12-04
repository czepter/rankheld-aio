import { and, asc, count, desc, eq, gt, max, sql } from "drizzle-orm";

import { db } from "#server/db";
import { auditLinks, auditPages, pages } from "#server/db/schema.postgres";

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

export async function listByRun(
  runId: number,
  options: { afterId?: number; limit: number },
): Promise<AuditPageRow[]> {
  return db
    .select()
    .from(auditPages)
    .where(
      and(
        eq(auditPages.runId, runId),
        options.afterId ? gt(auditPages.id, options.afterId) : undefined,
      ),
    )
    .orderBy(asc(auditPages.id))
    .limit(options.limit);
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
