import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lt,
  sql,
} from "drizzle-orm";

import { db } from "#server/db";
import { serpPreviewReads, serpPreviews } from "#server/db/schema.postgres";

export type SerpPreviewRow = typeof serpPreviews.$inferSelect;
export type NewSerpPreviewRow = typeof serpPreviews.$inferInsert;
export type SerpPreviewReadRow = typeof serpPreviewReads.$inferSelect;
export type NewSerpPreviewReadRow = typeof serpPreviewReads.$inferInsert;

/** The request key of a preview: one pending preview per project and key. */
export type SerpPreviewKey = {
  projectId: number;
  normalizedKeyword: string;
  locationCode: number;
  languageCode: string;
  device: "desktop" | "mobile";
  depth: number;
};

const sameKey = (key: SerpPreviewKey) =>
  and(
    eq(serpPreviews.projectId, key.projectId),
    eq(serpPreviews.normalizedKeyword, key.normalizedKeyword),
    eq(serpPreviews.locationCode, key.locationCode),
    eq(serpPreviews.languageCode, key.languageCode),
    eq(serpPreviews.device, key.device),
    eq(serpPreviews.depth, key.depth),
  );

/**
 * Inserts a pending preview. Throws a unique violation (`isUniqueViolation`)
 * when the project already has a pending preview with the same key.
 */
export async function insertPreview(
  values: NewSerpPreviewRow,
): Promise<SerpPreviewRow> {
  const [row] = await db.insert(serpPreviews).values(values).returning();
  return row!;
}

export async function findByCuid(
  projectId: number,
  cuid: string,
): Promise<SerpPreviewRow | undefined> {
  const [row] = await db
    .select()
    .from(serpPreviews)
    .where(
      and(eq(serpPreviews.projectId, projectId), eq(serpPreviews.cuid, cuid)),
    )
    .limit(1);
  return row;
}

export async function findById(id: number): Promise<SerpPreviewRow | null> {
  const [row] = await db
    .select()
    .from(serpPreviews)
    .where(eq(serpPreviews.id, id))
    .limit(1);
  return row ?? null;
}

export async function findPendingByKey(
  key: SerpPreviewKey,
): Promise<SerpPreviewRow | undefined> {
  const [row] = await db
    .select()
    .from(serpPreviews)
    .where(and(sameKey(key), eq(serpPreviews.state, "pending")))
    .limit(1);
  return row;
}

/** The newest finished preview of the key whose cache lifetime has not run out. */
export async function findFreshByKey(
  key: SerpPreviewKey,
  now: Date,
): Promise<SerpPreviewRow | undefined> {
  const [row] = await db
    .select()
    .from(serpPreviews)
    .where(
      and(
        sameKey(key),
        inArray(serpPreviews.state, ["done", "partial"]),
        gt(serpPreviews.expiresAt, now),
      ),
    )
    .orderBy(desc(serpPreviews.completedAt))
    .limit(1);
  return row;
}

export async function countPending(projectId: number): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(serpPreviews)
    .where(
      and(
        eq(serpPreviews.projectId, projectId),
        eq(serpPreviews.state, "pending"),
      ),
    );
  return row?.total ?? 0;
}

export async function listRecent(
  projectId: number,
  limit: number,
): Promise<SerpPreviewRow[]> {
  return db
    .select()
    .from(serpPreviews)
    .where(eq(serpPreviews.projectId, projectId))
    .orderBy(desc(serpPreviews.createdAt), desc(serpPreviews.id))
    .limit(limit);
}

export async function deleteById(id: number): Promise<void> {
  await db.delete(serpPreviews).where(eq(serpPreviews.id, id));
}

/** Retention: deletes previews created before `cutoff`; their reads follow by cascade. */
export async function deleteOlderThan(cutoff: Date): Promise<number> {
  const rows = await db
    .delete(serpPreviews)
    .where(lt(serpPreviews.createdAt, cutoff))
    .returning({ id: serpPreviews.id });
  return rows.length;
}

export async function insertReads(
  rows: NewSerpPreviewReadRow[],
): Promise<void> {
  if (rows.length === 0) return;
  await db.insert(serpPreviewReads).values(rows);
}

export async function setPostedCost(
  previewId: number,
  costUsd: number,
  spendReservationId: number | null,
): Promise<void> {
  await db
    .update(serpPreviews)
    .set({ costUsd, spendReservationId })
    .where(eq(serpPreviews.id, previewId));
}

export async function listReads(
  previewId: number,
): Promise<SerpPreviewReadRow[]> {
  return db
    .select()
    .from(serpPreviewReads)
    .where(eq(serpPreviewReads.previewId, previewId))
    .orderBy(asc(serpPreviewReads.seq));
}

export async function findReadByProviderTaskId(
  providerTaskId: string,
): Promise<(SerpPreviewReadRow & { previewCuid: string }) | undefined> {
  const [row] = await db
    .select({ read: serpPreviewReads, previewCuid: serpPreviews.cuid })
    .from(serpPreviewReads)
    .innerJoin(serpPreviews, eq(serpPreviews.id, serpPreviewReads.previewId))
    .where(eq(serpPreviewReads.providerTaskId, providerTaskId))
    .limit(1);
  return row ? { ...row.read, previewCuid: row.previewCuid } : undefined;
}

/** The ids among `providerTaskIds` that are still `posted` reads of this instance. */
export async function listPostedProviderTaskIds(
  providerTaskIds: readonly string[],
): Promise<Set<string>> {
  if (providerTaskIds.length === 0) return new Set();
  const rows = await db
    .select({ id: serpPreviewReads.providerTaskId })
    .from(serpPreviewReads)
    .where(
      and(
        inArray(serpPreviewReads.providerTaskId, [...providerTaskIds]),
        eq(serpPreviewReads.state, "posted"),
      ),
    );
  return new Set(rows.map((row) => row.id!).filter(Boolean));
}

/** Posted reads of a pending preview, oldest first. */
export async function listPostedReads(
  previewId: number,
): Promise<SerpPreviewReadRow[]> {
  return db
    .select()
    .from(serpPreviewReads)
    .where(
      and(
        eq(serpPreviewReads.previewId, previewId),
        eq(serpPreviewReads.state, "posted"),
      ),
    )
    .orderBy(asc(serpPreviewReads.postedAt));
}

/** Reads posted before `staleBefore` and not yet answered: fetched by id. */
export async function listStalePostedReads(
  staleBefore: Date,
  giveUpBefore: Date,
): Promise<SerpPreviewReadRow[]> {
  return db
    .select()
    .from(serpPreviewReads)
    .where(
      and(
        eq(serpPreviewReads.state, "posted"),
        lt(serpPreviewReads.postedAt, staleBefore),
        gte(serpPreviewReads.postedAt, giveUpBefore),
        sql`${serpPreviewReads.providerTaskId} is not null`,
      ),
    )
    .orderBy(asc(serpPreviewReads.postedAt));
}

/** Marks reads still posted after `giveUpBefore` as abandoned; returns their preview ids and how many reads. */
export async function abandonPostedBefore(
  giveUpBefore: Date,
): Promise<{ previewIds: number[]; reads: number }> {
  const rows = await db
    .update(serpPreviewReads)
    .set({ state: "abandoned", retrievedAt: new Date() })
    .where(
      and(
        eq(serpPreviewReads.state, "posted"),
        lt(serpPreviewReads.postedAt, giveUpBefore),
      ),
    )
    .returning({ previewId: serpPreviewReads.previewId });
  return {
    previewIds: [...new Set(rows.map((row) => row.previewId))],
    reads: rows.length,
  };
}

/** Pending previews that no longer have a posted read and were created before `before`. */
export async function listPendingWithoutPostedReads(
  before: Date,
): Promise<number[]> {
  const rows = await db
    .select({ id: serpPreviews.id })
    .from(serpPreviews)
    .leftJoin(
      serpPreviewReads,
      and(
        eq(serpPreviewReads.previewId, serpPreviews.id),
        eq(serpPreviewReads.state, "posted"),
      ),
    )
    .where(
      and(
        eq(serpPreviews.state, "pending"),
        lt(serpPreviews.createdAt, before),
        isNull(serpPreviewReads.id),
      ),
    );
  return rows.map((row) => row.id);
}

/**
 * Stores the answer of a posted read. Only a read that is still `posted` is
 * written, so a postback and a sweep delivering the same task write once.
 * Returns whether this call stored it.
 */
export async function claimReadResult(
  readId: number,
  values: {
    state: "ok" | "partial" | "empty" | "failed";
    items: unknown;
    features: unknown;
    featureItems: unknown;
    depthFetched: number | null;
  },
  retrievedAt: Date,
): Promise<boolean> {
  const rows = await db
    .update(serpPreviewReads)
    .set({ ...values, retrievedAt })
    .where(
      and(
        eq(serpPreviewReads.id, readId),
        eq(serpPreviewReads.state, "posted"),
      ),
    )
    .returning({ id: serpPreviewReads.id });
  return rows.length > 0;
}

/** Takes the row lock of a preview inside a transaction, so two closers run one after the other. */
export async function lockForClose(
  id: number,
): Promise<SerpPreviewRow | undefined> {
  const [row] = await db
    .select()
    .from(serpPreviews)
    .where(eq(serpPreviews.id, id))
    .for("update")
    .limit(1);
  return row;
}

export async function closePreview(
  id: number,
  values: {
    state: "done" | "partial" | "failed";
    readsOk: number;
    readsFailed: number;
    result: unknown;
    completedAt: Date;
    expiresAt: Date;
  },
): Promise<void> {
  await db
    .update(serpPreviews)
    .set(values)
    .where(and(eq(serpPreviews.id, id), eq(serpPreviews.state, "pending")));
}

/** Counters shown while the preview is still pending. */
export async function setReadCounters(
  id: number,
  readsOk: number,
  readsFailed: number,
): Promise<void> {
  await db
    .update(serpPreviews)
    .set({ readsOk, readsFailed })
    .where(eq(serpPreviews.id, id));
}
