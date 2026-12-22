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

export type LinkTarget = {
  /** The address the caller asks about. */
  target: string;
  /** Addresses that redirect to it; links to them count for it. */
  aliases: string[];
};

export type LinkSources = {
  target: string;
  /** Distinct pages of the run that link to the target or one of its aliases. */
  total: number;
  /** At most `perTarget` of them, by address; `via` is the alias linked. */
  sources: Array<{ url: string; anchor: string; via?: string }>;
};

/**
 * For each target, the distinct pages that link to it or to one of its
 * aliases. A page linking both is listed once, by its direct link. Targets
 * are looked up by `to_page_id` (indexed); only addresses without a page in
 * the run fall back to `to_url`, which has no index.
 */
export async function sourcesByTargets(
  runId: number,
  targets: LinkTarget[],
  perTarget: number,
): Promise<LinkSources[]> {
  if (targets.length === 0) return [];

  const addresses = targets.flatMap(({ target, aliases }) => [
    { address: target, target, direct: true },
    ...aliases.map((address) => ({ address, target, direct: false })),
  ]);
  const pageRows = (await db.execute(sql`
    SELECT id::float8 AS id, url
    FROM audit_pages
    WHERE run_id = ${runId}
      AND url IN (${sqlList([...new Set(addresses.map((a) => a.address))])})
  `)) as unknown as Array<{ id: number; url: string }>;
  const pageIds = new Map(pageRows.map((row) => [row.url, row.id]));
  const unresolved = [
    ...new Set(
      addresses
        .map((a) => a.address)
        .filter((address) => !pageIds.has(address)),
    ),
  ];

  const values = sql.join(
    addresses.map(
      (a) =>
        sql`(${a.address}::text, ${a.target}::text, ${a.direct}::boolean, ${pageIds.get(a.address) ?? null}::bigint)`,
    ),
    sql`, `,
  );
  // An address without a page in the run only has links with a null
  // `to_page_id`; read them once, then match them to the addresses.
  const byUrl =
    unresolved.length > 0
      ? sql`
      UNION ALL
      SELECT a.target, a.direct, a.address, fp.url AS source_url, l.anchor
      FROM audit_links l
      JOIN addr a ON a.address = l.to_url AND a.page_id IS NULL
      JOIN audit_pages fp ON fp.id = l.from_page_id
      WHERE l.run_id = ${runId}
        AND l.to_page_id IS NULL
        AND l.to_url IN (${sqlList(unresolved)})
        AND fp.url <> a.address AND fp.url <> a.target`
      : sql``;

  const rows = (await db.execute(sql`
    WITH addr(address, target, direct, page_id) AS (VALUES ${values}),
    hits AS (
      SELECT a.target, a.direct, a.address, fp.url AS source_url, l.anchor
      FROM addr a
      JOIN audit_links l ON l.run_id = ${runId} AND l.to_page_id = a.page_id
      JOIN audit_pages fp ON fp.id = l.from_page_id
      WHERE a.page_id IS NOT NULL
        AND fp.url <> a.address AND fp.url <> a.target
      ${byUrl}
    ),
    best AS (
      SELECT DISTINCT ON (target, source_url)
        target, source_url, anchor,
        CASE WHEN direct THEN NULL ELSE address END AS via
      FROM hits
      ORDER BY target, source_url, direct DESC, address
    ),
    totals AS (SELECT target, COUNT(*)::int AS total FROM best GROUP BY target),
    ranked AS (
      SELECT *, ROW_NUMBER() OVER (PARTITION BY target ORDER BY source_url) AS position
      FROM best
    )
    SELECT r.target, t.total, r.source_url AS "sourceUrl", r.anchor, r.via
    FROM ranked r
    JOIN totals t ON t.target = r.target
    WHERE r.position <= ${perTarget}
    ORDER BY r.target, r.source_url
  `)) as unknown as Array<{
    target: string;
    total: number;
    sourceUrl: string;
    anchor: string;
    via: string | null;
  }>;

  return [...Map.groupBy(rows, (row) => row.target)].map(([target, group]) => ({
    target,
    total: group[0]!.total,
    sources: group.map((row) => ({
      url: row.sourceUrl,
      anchor: row.anchor,
      ...(row.via && { via: row.via }),
    })),
  }));
}
