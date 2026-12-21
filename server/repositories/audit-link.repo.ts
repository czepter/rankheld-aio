import { sql } from "drizzle-orm";

import { db } from "#server/db";
import { sqlList } from "#server/repositories/sql-list";
import { auditLinks, auditPages } from "#server/db/schema.postgres";

import type { AuditExecutor } from "./audit-frontier.repo";

export type NewAuditLink = typeof auditLinks.$inferInsert;

const CHUNK = 1_000;

export async function insertMany(
  rows: NewAuditLink[],
  executor: AuditExecutor = db,
): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK) {
    await executor.insert(auditLinks).values(rows.slice(i, i + CHUNK));
  }
}

/** Points the links of a range of source pages at the pages they lead to. */
export async function resolveTargets(
  runId: number,
  fromId: number,
  toId: number,
): Promise<void> {
  await db.execute(sql`
    update ${auditLinks} set to_page_id = target.id
    from ${auditPages} as target
    where ${auditLinks.runId} = ${runId}
      and ${auditLinks.fromPageId} between ${fromId} and ${toId}
      and target.run_id = ${runId}
      and target.url = ${auditLinks.toUrl}
  `);
}

/** Removes up to `size` links of a run and says how many that were. */
export async function removeBatch(
  runId: number,
  size: number,
): Promise<number> {
  const removed = await db.execute(sql`
    delete from ${auditLinks} where ctid in (
      select ctid from ${auditLinks} where run_id = ${runId} limit ${size}
    )
    returning 1
  `);
  return removed.length;
}

/** Distinct internal source pages linking to each target page of a run. */
export async function distinctInboundCounts(
  runId: number,
  targetPageIds: number[],
): Promise<Map<number, number>> {
  if (targetPageIds.length === 0) return new Map();

  const rows = (await db.execute(sql`
    SELECT to_page_id::int AS "pageId", COUNT(DISTINCT from_page_id)::int AS n
    FROM audit_links
    WHERE run_id = ${runId}
      AND to_page_id IN (${sqlList(targetPageIds)})
      AND from_page_id <> to_page_id
    GROUP BY to_page_id
  `)) as unknown as { pageId: number; n: number }[];

  return new Map(rows.map((row) => [row.pageId, row.n]));
}

export type LinkSourceRow = {
  toUrl: string;
  sourceUrl: string;
  anchor: string;
  /** How many pages of the run link to `toUrl`, of which `perTarget` come. */
  total: number;
};

/** For each target URL of a run, the pages that link to it, by address. */
export async function sourcesByTargetUrls(
  runId: number,
  targetUrls: string[],
  perTarget: number,
): Promise<LinkSourceRow[]> {
  if (targetUrls.length === 0) return [];

  return (await db.execute(sql`
    SELECT "toUrl", "sourceUrl", anchor, total FROM (
      SELECT l.to_url AS "toUrl", p.url AS "sourceUrl", l.anchor,
        COUNT(*) OVER (PARTITION BY l.to_url)::int AS total,
        ROW_NUMBER() OVER (PARTITION BY l.to_url ORDER BY p.url) AS position
      FROM audit_links l
      JOIN audit_pages p ON p.id = l.from_page_id
      WHERE l.run_id = ${runId}
        AND l.to_url IN (${sqlList(targetUrls)})
        AND p.url <> l.to_url
    ) ranked
    WHERE position <= ${perTarget}
    ORDER BY "toUrl", "sourceUrl"
  `)) as unknown as LinkSourceRow[];
}
