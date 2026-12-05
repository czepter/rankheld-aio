import { sql } from "drizzle-orm";

import { db } from "#server/db";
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
