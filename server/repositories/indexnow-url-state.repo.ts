import {
  and,
  asc,
  count,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";

import { db } from "#server/db";
import { indexnowUrlState } from "#server/db/schema.postgres";

/** Rows per statement: well under the driver's parameter limit. */
const BATCH = 1000;

function chunks<T>(items: readonly T[], size = BATCH): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

export type PendingUrl = {
  url: string;
  kind: "new" | "changed";
  sitemapLastmod: Date | null;
};

const s = indexnowUrlState;

/**
 * A URL a recent crawl listed that the search engines have not heard about:
 * never sent (and not part of the baseline), or listed with a `lastmod` later
 * than the one sent last.
 */
function pendingWhere(
  projectId: number,
  freshSince: Date,
  kinds: "new" | "new_and_changed",
  hosts: readonly string[],
) {
  const isNew = and(isNull(s.lastSubmittedAt), eq(s.baseline, false));
  const isChanged = and(
    isNotNull(s.sitemapLastmod),
    or(
      and(
        isNotNull(s.lastLastmod),
        sql`${s.sitemapLastmod} > ${s.lastLastmod}`,
      ),
      // Sent without a date, listed with one now. A baseline row has not been
      // sent, and takes its first date as the baseline instead.
      and(isNull(s.lastLastmod), isNotNull(s.lastSubmittedAt)),
    ),
  );
  return and(
    eq(s.projectId, projectId),
    // Only hosts a search engine can be told about; the rest would stay
    // pending for ever and take room from the others.
    inArray(s.host, [...hosts]),
    gte(s.seenAt, freshSince),
    kinds === "new" ? isNew : or(isNew, isChanged),
  );
}

/** Oldest change first; URLs without a date after the dated ones. */
export async function listPending(
  projectId: number,
  freshSince: Date,
  kinds: "new" | "new_and_changed",
  limit: number,
  hosts: readonly string[],
): Promise<PendingUrl[]> {
  if (hosts.length === 0) return [];
  const rows = await db
    .select({
      url: s.url,
      sitemapLastmod: s.sitemapLastmod,
      lastSubmittedAt: s.lastSubmittedAt,
      baseline: s.baseline,
    })
    .from(s)
    .where(pendingWhere(projectId, freshSince, kinds, hosts))
    .orderBy(sql`${s.sitemapLastmod} asc nulls last`, asc(s.url))
    .limit(limit);
  return rows.map((row) => ({
    url: row.url,
    sitemapLastmod: row.sitemapLastmod,
    kind: row.lastSubmittedAt === null && !row.baseline ? "new" : "changed",
  }));
}

export async function countPending(
  projectId: number,
  freshSince: Date,
  hosts: readonly string[],
): Promise<{ new: number; changed: number }> {
  if (hosts.length === 0) return { new: 0, changed: 0 };
  const [row] = await db
    .select({
      newCount: sql<number>`count(*) filter (where ${s.lastSubmittedAt} is null and not ${s.baseline})::int`,
      changedCount: sql<number>`count(*) filter (where ${s.lastSubmittedAt} is not null or ${s.baseline})::int`,
    })
    .from(s)
    .where(pendingWhere(projectId, freshSince, "new_and_changed", hosts));
  return { new: row?.newCount ?? 0, changed: row?.changedCount ?? 0 };
}

/** Whether a recent crawl listed any `lastmod` at all. */
export async function hasRecentLastmod(
  projectId: number,
  freshSince: Date,
  hosts: readonly string[],
): Promise<boolean> {
  if (hosts.length === 0) return false;
  const [row] = await db
    .select({ total: count() })
    .from(s)
    .where(
      and(
        eq(s.projectId, projectId),
        inArray(s.host, [...hosts]),
        gte(s.seenAt, freshSince),
        isNotNull(s.sitemapLastmod),
      ),
    );
  return (row?.total ?? 0) > 0;
}

/**
 * What the latest crawl listed. A baseline row without a date adopts the first
 * one it is given as its baseline, so a sitemap that starts to carry `lastmod`
 * does not turn every URL into a change.
 */
export async function upsertSitemapEntries(
  projectId: number,
  entries: Array<{ url: string; lastmod: Date | null }>,
  seenAt: Date,
  { asBaseline = false }: { asBaseline?: boolean } = {},
): Promise<void> {
  for (const batch of chunks(entries)) {
    await db
      .insert(s)
      .values(
        batch.map((entry) => ({
          projectId,
          url: entry.url,
          sitemapLastmod: entry.lastmod,
          seenAt,
          ...(asBaseline && { baseline: true, lastLastmod: entry.lastmod }),
        })),
      )
      .onConflictDoUpdate({
        target: [s.projectId, s.url],
        set: {
          sitemapLastmod: sql`excluded.sitemap_lastmod`,
          seenAt: sql`excluded.seen_at`,
          // A baseline crawl takes what is listed as the starting point for
          // every URL that was never sent; sent ones keep what they announced.
          ...(asBaseline
            ? {
                baseline: sql`case when ${s.lastSubmittedAt} is null then true else ${s.baseline} end`,
                lastLastmod: sql`case when ${s.lastSubmittedAt} is null then excluded.sitemap_lastmod else ${s.lastLastmod} end`,
              }
            : {
                lastLastmod: sql`case when ${s.baseline} and ${s.lastLastmod} is null then excluded.sitemap_lastmod else ${s.lastLastmod} end`,
              }),
        },
      });
  }
}

/**
 * Forgets URLs a complete crawl no longer listed: rows an earlier crawl saw
 * (`seen_at` set) and this one did not (`seen_at` older than `crawledAt`).
 * URLs that were only ever pasted have no `seen_at` and stay.
 */
export async function deleteNotSeenSince(
  projectId: number,
  crawledAt: Date,
): Promise<number> {
  const rows = await db
    .delete(s)
    .where(
      and(
        eq(s.projectId, projectId),
        isNotNull(s.seenAt),
        lt(s.seenAt, crawledAt),
      ),
    )
    .returning({ url: s.url });
  return rows.length;
}

/** Whether the project has any URL state at all. */
export async function hasAny(projectId: number): Promise<boolean> {
  const [row] = await db
    .select({ total: count() })
    .from(s)
    .where(eq(s.projectId, projectId));
  return (row?.total ?? 0) > 0;
}

/** URLs the search engines accepted. `lastmod` is what was announced. */
export async function markSubmitted(
  projectId: number,
  entries: Array<{ url: string; lastmod: Date | null }>,
  at: Date,
): Promise<void> {
  for (const batch of chunks(entries)) {
    await db
      .insert(s)
      .values(
        batch.map((entry) => ({
          projectId,
          url: entry.url,
          lastSubmittedAt: at,
          lastLastmod: entry.lastmod,
        })),
      )
      .onConflictDoUpdate({
        target: [s.projectId, s.url],
        set: {
          lastSubmittedAt: at,
          baseline: false,
          lastLastmod: sql`coalesce(excluded.last_lastmod, ${s.sitemapLastmod})`,
        },
      });
  }
}

/** The dates the latest crawl listed for some URLs. */
export async function findSitemapLastmods(
  projectId: number,
  urls: string[],
): Promise<Map<string, Date | null>> {
  const found = new Map<string, Date | null>();
  for (const batch of chunks(urls)) {
    const rows = await db
      .select({ url: s.url, sitemapLastmod: s.sitemapLastmod })
      .from(s)
      .where(and(eq(s.projectId, projectId), inArray(s.url, batch)));
    for (const row of rows) found.set(row.url, row.sitemapLastmod);
  }
  return found;
}

/**
 * Everything that exists now is the starting point: never-sent rows become the
 * baseline, and every row takes its current `lastmod` as the one "sent".
 * `urls` are listed sitemap URLs that have no row yet.
 */
export async function seedBaseline(
  projectId: number,
  urls: string[],
  seenAt: Date,
): Promise<void> {
  await db
    .update(s)
    .set({ baseline: true })
    .where(and(eq(s.projectId, projectId), isNull(s.lastSubmittedAt)));
  await db
    .update(s)
    .set({ lastLastmod: sql`${s.sitemapLastmod}` })
    .where(and(eq(s.projectId, projectId), isNotNull(s.sitemapLastmod)));

  for (const batch of chunks(urls)) {
    await db
      .insert(s)
      .values(batch.map((url) => ({ projectId, url, baseline: true, seenAt })))
      .onConflictDoNothing();
  }
}

export async function deleteByProjectId(projectId: number): Promise<void> {
  await db.delete(s).where(eq(s.projectId, projectId));
}
