import { and, asc, eq, gte, inArray, lte, sql, type SQL } from "drizzle-orm";

import { db } from "#server/db";
import { backlinkSnapshots } from "#server/db/schema.postgres";
import type { BacklinkSnapshotSource } from "~~/shared/utils/backlink-archive";

export type BacklinkSnapshotRow = typeof backlinkSnapshots.$inferSelect;

export type BacklinkSnapshotWrite = {
  projectId: number;
  /** `YYYY-MM-DD`, UTC. */
  day: string;
  source: BacklinkSnapshotSource;
  backlinks: number | null;
  referringDomains: number | null;
  referringPages: number | null;
  rank: number | null;
  backlinksSpamScore: number | null;
  targetSpamScore: number | null;
  brokenBacklinks: number | null;
  brokenPages: number | null;
  newBacklinks: number | null;
  lostBacklinks: number | null;
  newReferringDomains: number | null;
  lostReferringDomains: number | null;
  ledgerEntryId: number | null;
};

/**
 * Writes one day. Two writers can meet on a day, and the better source wins:
 * `scheduled` replaces `manual` and `provider_history`, `manual` replaces only
 * `provider_history` (a second manual overview the same day changes nothing),
 * `provider_history` replaces only itself. Returns the source the row holds
 * afterwards.
 */
export async function upsertByPriority(
  row: BacklinkSnapshotWrite,
): Promise<BacklinkSnapshotSource> {
  const rank = (source: SQL | typeof backlinkSnapshots.source) =>
    sql`(case ${source} when 'scheduled' then 3 when 'manual' then 2 else 1 end)`;
  const [saved] = await db
    .insert(backlinkSnapshots)
    .values(row)
    .onConflictDoUpdate({
      target: [backlinkSnapshots.projectId, backlinkSnapshots.day],
      set: {
        source: sql`excluded.source`,
        backlinks: sql`excluded.backlinks`,
        referringDomains: sql`excluded.referring_domains`,
        referringPages: sql`excluded.referring_pages`,
        rank: sql`excluded.rank`,
        backlinksSpamScore: sql`excluded.backlinks_spam_score`,
        targetSpamScore: sql`excluded.target_spam_score`,
        brokenBacklinks: sql`excluded.broken_backlinks`,
        brokenPages: sql`excluded.broken_pages`,
        newBacklinks: sql`excluded.new_backlinks`,
        lostBacklinks: sql`excluded.lost_backlinks`,
        newReferringDomains: sql`excluded.new_referring_domains`,
        lostReferringDomains: sql`excluded.lost_referring_domains`,
        ledgerEntryId: sql`excluded.ledger_entry_id`,
      },
      // The same source updates itself only for a provider point (its figures
      // move with the provider's revisions) and for a scheduled run repeated on
      // the same day (a new answer replaces the old one); a manual row stays.
      setWhere: sql`${rank(sql`excluded.source`)} > ${rank(backlinkSnapshots.source)}
        or (excluded.source = ${backlinkSnapshots.source} and excluded.source <> 'manual')`,
    })
    .returning({ source: backlinkSnapshots.source });
  if (saved) return saved.source as BacklinkSnapshotSource;
  // Nothing changed: the row of this day has a better source; read it.
  const [kept] = await db
    .select({ source: backlinkSnapshots.source })
    .from(backlinkSnapshots)
    .where(
      and(
        eq(backlinkSnapshots.projectId, row.projectId),
        eq(backlinkSnapshots.day, row.day),
      ),
    );
  return (kept?.source ?? row.source) as BacklinkSnapshotSource;
}

/** Rows of one project between two days (both inclusive), oldest first. */
export async function listRange(
  projectId: number,
  from: string | null,
  to: string | null,
): Promise<BacklinkSnapshotRow[]> {
  return db
    .select()
    .from(backlinkSnapshots)
    .where(
      and(
        eq(backlinkSnapshots.projectId, projectId),
        from ? gte(backlinkSnapshots.day, from) : undefined,
        to ? lte(backlinkSnapshots.day, to) : undefined,
      ),
    )
    .orderBy(asc(backlinkSnapshots.day));
}

/** The newest `scheduled` day per project, for the due rule. */
export async function lastScheduledDays(
  projectIds: readonly number[],
): Promise<Map<number, string>> {
  if (projectIds.length === 0) return new Map();
  const rows = await db
    .select({
      projectId: backlinkSnapshots.projectId,
      day: sql<string>`max(${backlinkSnapshots.day})::text`,
    })
    .from(backlinkSnapshots)
    .where(
      and(
        inArray(backlinkSnapshots.projectId, [...projectIds]),
        eq(backlinkSnapshots.source, "scheduled"),
      ),
    )
    .groupBy(backlinkSnapshots.projectId);
  return new Map(rows.map((row) => [row.projectId, row.day]));
}

/** The first `scheduled` day of one project: "Eigene Aufzeichnung seit ...". */
export async function firstScheduledDay(
  projectId: number,
): Promise<string | null> {
  const [row] = await db
    .select({ day: sql<string | null>`min(${backlinkSnapshots.day})::text` })
    .from(backlinkSnapshots)
    .where(
      and(
        eq(backlinkSnapshots.projectId, projectId),
        eq(backlinkSnapshots.source, "scheduled"),
      ),
    );
  return row?.day ?? null;
}
