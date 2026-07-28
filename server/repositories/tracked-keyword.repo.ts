import { and, desc, eq, inArray } from "drizzle-orm";

import { db } from "#server/db";
import { trackedKeywords } from "#server/db/schema.postgres";

export type TrackedKeywordRow = typeof trackedKeywords.$inferSelect;
export type NewTrackedKeywordRow = typeof trackedKeywords.$inferInsert;

/**
 * A project's tracked keyword by its own cuid. Consumed by
 * `getTrackedKeywordSnapshot`, `getTrackedKeywordDetail`,
 * `getTrackedKeywordHistory` and `updateTrackedKeyword` in
 * server/utils/serp-keywords.ts.
 */
export async function findByProjectAndCuid(
  projectId: number,
  cuid: string,
): Promise<TrackedKeywordRow | undefined> {
  const rows = await db
    .select()
    .from(trackedKeywords)
    .where(and(eq(trackedKeywords.projectId, projectId), eq(trackedKeywords.cuid, cuid)))
    .limit(1);

  return rows[0];
}

/**
 * Every tracked keyword for a project, unordered. Consumed by
 * `latestSerpItemsByKeyword` (server/utils/tracked-competitors.ts, filters
 * `active` in JS) and `listTrackedKeywordGroupDtos`
 * (server/utils/tracked-keyword-groups.ts, needs `groupId`/`normalizedKeyword`
 * for every row regardless of `active`).
 */
export async function listByProject(projectId: number): Promise<TrackedKeywordRow[]> {
  return db.select().from(trackedKeywords).where(eq(trackedKeywords.projectId, projectId));
}

/** Every tracked keyword for a project, newest first. Consumed by `listTrackedKeywordDtos`. */
export async function listByProjectOrderedByCreatedAtDesc(
  projectId: number,
): Promise<TrackedKeywordRow[]> {
  return db
    .select()
    .from(trackedKeywords)
    .where(eq(trackedKeywords.projectId, projectId))
    .orderBy(desc(trackedKeywords.createdAt));
}

/**
 * `serpKeywordId`s of a project's *active* tracked keywords. Consumed by
 * `getProjectSerpTrend`, which only aggregates active keywords into the
 * project-wide trend (unlike `listByProject`, which is unfiltered).
 */
export async function listActiveSerpKeywordIdsByProject(
  projectId: number,
): Promise<{ serpKeywordId: number }[]> {
  return db
    .select({ serpKeywordId: trackedKeywords.serpKeywordId })
    .from(trackedKeywords)
    .where(and(eq(trackedKeywords.projectId, projectId), eq(trackedKeywords.active, true)));
}

/**
 * `fetchFrequency` of every *active* tracked keyword referencing a technical
 * unit. Consumed by `recomputeSerpKeywordFrequency`, which resolves the
 * unit's cadence as `MAX(fetchFrequency)` across these rows.
 */
export async function listActiveFetchFrequenciesBySerpKeywordId(
  serpKeywordId: number,
): Promise<{ fetchFrequency: string }[]> {
  return db
    .select({ fetchFrequency: trackedKeywords.fetchFrequency })
    .from(trackedKeywords)
    .where(
      and(eq(trackedKeywords.serpKeywordId, serpKeywordId), eq(trackedKeywords.active, true)),
    );
}

/**
 * Insert-or-ignore keyed on the `(projectId, serpKeywordId)` unique index.
 * Returns `undefined` when the project already tracks this technical unit —
 * matches `createTrackedKeywords`'s per-keyword dedup in
 * server/utils/serp-keywords.ts.
 */
export async function insertIgnoringDuplicate(
  values: NewTrackedKeywordRow,
): Promise<{ id: number } | undefined> {
  const rows = await db
    .insert(trackedKeywords)
    .values(values)
    .onConflictDoNothing({
      target: [trackedKeywords.projectId, trackedKeywords.serpKeywordId],
    })
    .returning({ id: trackedKeywords.id });

  return rows[0];
}

export type TrackedKeywordPatch = Partial<{
  active: boolean;
  targetPageId: number | null;
  targetPageUrl: string | null;
  groupId: number | null;
  fetchFrequency: string;
}>;

/**
 * Partial update by id. `patch` is the exact column set the caller wants
 * changed (already assembled — this repository does not infer which fields
 * to touch, matching `updateTrackedKeyword`'s validation-then-assemble
 * shape). No-ops without querying when `patch` is empty.
 */
export async function update(id: number, patch: TrackedKeywordPatch): Promise<void> {
  if (Object.keys(patch).length === 0) return;
  await db.update(trackedKeywords).set(patch).where(eq(trackedKeywords.id, id));
}

/**
 * Bulk `fetchFrequency` update scoped to a project's own tracked keywords
 * (`cuid IN ids AND projectId = projectId`, so unowned/foreign cuids in the
 * list are silently excluded rather than erroring). Returns the affected
 * technical units so the caller can recompute their resolved cadence.
 * Consumed by `bulk-frequency.post.ts`.
 */
export async function updateFetchFrequencyByProjectAndCuids(
  projectId: number,
  cuids: readonly string[],
  fetchFrequency: string,
): Promise<{ serpKeywordId: number }[]> {
  return db
    .update(trackedKeywords)
    .set({ fetchFrequency })
    .where(
      and(eq(trackedKeywords.projectId, projectId), inArray(trackedKeywords.cuid, [...cuids])),
    )
    .returning({ serpKeywordId: trackedKeywords.serpKeywordId });
}
