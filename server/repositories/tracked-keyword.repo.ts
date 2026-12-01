import {
  and,
  asc,
  count,
  desc,
  eq,
  ilike,
  inArray,
  sql,
  type AnyColumn,
  type SQL,
} from "drizzle-orm";

import { db } from "#server/db";
import {
  projects,
  serpKeywords,
  trackedKeywords,
} from "#server/db/schema.postgres";

export type TrackedKeywordRow = typeof trackedKeywords.$inferSelect;
export type NewTrackedKeywordRow = typeof trackedKeywords.$inferInsert;

/**
 * "Some project actively tracks this unit": the one predicate every planner
 * that spends a query on a unit must use. A unit with only paused trackings, or
 * none at all (its last project was deleted; trackings go with the project by
 * cascade, the unit stays), is not measured. `serp_keywords.active` is not
 * this: it only holds the admin pause and is never derived from the trackings.
 * `unitId` is the unit's id column (or a raw `k.id`) of the enclosing query.
 */
export function activeTrackingExists(unitId: SQL | AnyColumn): SQL {
  return sql`EXISTS (SELECT 1 FROM tracked_keywords t WHERE t.serp_keyword_id = ${unitId} AND t.active)`;
}

/**
 * `activated_at` for an update that carries `patch.active`. Postgres evaluates
 * the right-hand side of SET against the row as it was BEFORE the update, so
 * `active` here is the OLD value: false -> true stamps now(), true -> true keeps
 * the stamp (a repeated "activate" must not move it), and pausing leaves it
 * alone. No stamp is needed on insert, the column default is now().
 */
function withActivatedAt(patch: TrackedKeywordPatch) {
  if (patch.active !== true) return patch;
  return {
    ...patch,
    activatedAt: sql`CASE WHEN ${trackedKeywords.active} THEN ${trackedKeywords.activatedAt} ELSE now() END`,
  };
}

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
    .where(
      and(
        eq(trackedKeywords.projectId, projectId),
        eq(trackedKeywords.cuid, cuid),
      ),
    )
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
export async function listByProject(
  projectId: number,
): Promise<TrackedKeywordRow[]> {
  return db
    .select()
    .from(trackedKeywords)
    .where(eq(trackedKeywords.projectId, projectId));
}

/** Every tracked keyword for a project, newest first. Consumed by `buildTrackedKeywordDtos` (the listing and the ranking-alert run). */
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
 * Move each tracking's ranking-alert marker (`alert_evaluated_through`, a UTC
 * measurement day) forward to `date`. GREATEST makes the marker monotone: a
 * manual run, a retried job or an older date in `entries` can never move it
 * back. One UPDATE per distinct date; a nightly run carries only a handful of
 * dates. `updated_at` is left alone, the marker is not a user edit.
 */
export async function advanceAlertEvaluatedThrough(
  entries: readonly { id: number; date: string }[],
): Promise<void> {
  const newestById = new Map<number, string>();
  for (const { id, date } of entries) {
    const known = newestById.get(id);
    if (known === undefined || date > known) newestById.set(id, date);
  }
  const idsByDate = new Map<string, number[]>();
  for (const [id, date] of newestById) {
    idsByDate.set(date, [...(idsByDate.get(date) ?? []), id]);
  }
  for (const [date, ids] of idsByDate) {
    await db
      .update(trackedKeywords)
      .set({
        alertEvaluatedThrough: sql`GREATEST(COALESCE(${trackedKeywords.alertEvaluatedThrough}, ${date}::date), ${date}::date)`,
      })
      .where(inArray(trackedKeywords.id, ids));
  }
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
    .where(
      and(
        eq(trackedKeywords.projectId, projectId),
        eq(trackedKeywords.active, true),
      ),
    );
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
      and(
        eq(trackedKeywords.serpKeywordId, serpKeywordId),
        eq(trackedKeywords.active, true),
      ),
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
  measureMode: string;
}>;

/**
 * Partial update by id. `patch` is the exact column set the caller wants
 * changed (already assembled — this repository does not infer which fields
 * to touch, matching `updateTrackedKeyword`'s validation-then-assemble
 * shape). No-ops without querying when `patch` is empty.
 */
export async function update(
  id: number,
  patch: TrackedKeywordPatch,
): Promise<void> {
  if (Object.keys(patch).length === 0) return;
  await db
    .update(trackedKeywords)
    .set(withActivatedAt(patch))
    .where(eq(trackedKeywords.id, id));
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
      and(
        eq(trackedKeywords.projectId, projectId),
        inArray(trackedKeywords.cuid, [...cuids]),
      ),
    )
    .returning({ serpKeywordId: trackedKeywords.serpKeywordId });
}

/**
 * Bulk `measureMode` update scoped to a project's own tracked keywords, same
 * shape as `updateFetchFrequencyByProjectAndCuids`.
 */
export async function updateMeasureModeByProjectAndCuids(
  projectId: number,
  cuids: readonly string[],
  measureMode: string,
): Promise<{ serpKeywordId: number }[]> {
  return db
    .update(trackedKeywords)
    .set({ measureMode })
    .where(
      and(
        eq(trackedKeywords.projectId, projectId),
        inArray(trackedKeywords.cuid, [...cuids]),
      ),
    )
    .returning({ serpKeywordId: trackedKeywords.serpKeywordId });
}

/**
 * Units among `serpKeywordIds` that measure "be sure": at least one tracking
 * that is active and chose the mode, on a unit that is itself active. Read live
 * on every use rather than denormalized onto serp_keywords, so deleting or
 * pausing a tracking takes effect on the next check.
 */
export async function listBeSureSerpKeywordIds(
  serpKeywordIds: number[],
): Promise<{ serpKeywordId: number }[]> {
  if (serpKeywordIds.length === 0) return [];
  return db
    .select({ serpKeywordId: trackedKeywords.serpKeywordId })
    .from(trackedKeywords)
    .where(
      and(
        inArray(trackedKeywords.serpKeywordId, serpKeywordIds),
        eq(trackedKeywords.active, true),
        eq(trackedKeywords.measureMode, "be_sure"),
        sql`EXISTS (SELECT 1 FROM serp_keywords k WHERE k.id = ${trackedKeywords.serpKeywordId} AND k.active)`,
      ),
    );
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): `update`'s sibling
 * with `.returning({id, serpKeywordId})`, for
 * server/api/admin/dataforseo/tracked-keywords/[id].patch.ts — the one
 * endpoint that addresses a tracked keyword by its raw numeric id (no
 * project cuid, no `requireOwnedProject`) and needs the affected
 * `serpKeywordId` back to recompute the technical unit's resolved cadence.
 * Moved verbatim from that adapter's inline `db.update(trackedKeywords)
 * .set({active}).where(eq(trackedKeywords.id, id)).returning({id,
 * serpKeywordId})` call.
 */
export async function updateReturningIdAndSerpKeywordId(
  id: number,
  patch: TrackedKeywordPatch,
): Promise<{ id: number; serpKeywordId: number }[]> {
  return db
    .update(trackedKeywords)
    .set(withActivatedAt(patch))
    .where(eq(trackedKeywords.id, id))
    .returning({
      id: trackedKeywords.id,
      serpKeywordId: trackedKeywords.serpKeywordId,
    });
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): tracked keywords for
 * a technical unit joined with their project's `rootUrl`, for
 * server/api/admin/dataforseo/tracked-keywords.get.ts. Moved verbatim from
 * that adapter's inline `db.select({...}).from(trackedKeywords)
 * .innerJoin(projects, eq(trackedKeywords.projectId, projects.id))
 * .where(eq(trackedKeywords.serpKeywordId, serpKeywordId))` call.
 */
export type TrackedKeywordWithProjectRow = {
  id: number;
  cuid: string;
  projectId: number;
  projectName: string;
  keyword: string;
  active: boolean;
};

/**
 * ADDITIVE (server/utils/serp-import split): every project id tracking a
 * technical unit, unfiltered by `active` — moved verbatim from
 * `importSerpResult`'s project fan-out select in server/utils/serp-import.ts
 * (`db.select({ projectId }).from(trackedKeywords).where(eq(serpKeywordId))`,
 * no `active` predicate, unlike `listActiveSerpKeywordIdsByProject` above).
 */
export async function listProjectIdsBySerpKeywordId(
  serpKeywordId: number,
): Promise<{ projectId: number }[]> {
  return db
    .select({ projectId: trackedKeywords.projectId })
    .from(trackedKeywords)
    .where(eq(trackedKeywords.serpKeywordId, serpKeywordId));
}

export async function listWithProjectBySerpKeywordId(
  serpKeywordId: number,
): Promise<TrackedKeywordWithProjectRow[]> {
  return db
    .select({
      id: trackedKeywords.id,
      cuid: trackedKeywords.cuid,
      projectId: trackedKeywords.projectId,
      projectName: projects.rootUrl,
      keyword: trackedKeywords.keyword,
      active: trackedKeywords.active,
    })
    .from(trackedKeywords)
    .innerJoin(projects, eq(trackedKeywords.projectId, projects.id))
    .where(eq(trackedKeywords.serpKeywordId, serpKeywordId));
}

/**
 * How many projects track each technical unit, keyed by `serpKeywordId`, and
 * how many of those trackings are active. Split out of
 * server/utils/dataforseo-admin.ts (spec 5.1). Units nobody tracks are absent
 * from the result rather than present with 0 — the caller defaults them, same
 * as the original.
 */
export async function countBySerpKeywordId(): Promise<
  Array<{
    serpKeywordId: number;
    trackedByCount: number;
    activeTrackedByCount: number;
  }>
> {
  return db
    .select({
      serpKeywordId: trackedKeywords.serpKeywordId,
      trackedByCount: count(trackedKeywords.id),
      activeTrackedByCount:
        sql<number>`count(*) FILTER (WHERE ${trackedKeywords.active})`.mapWith(
          Number,
        ),
    })
    .from(trackedKeywords)
    .groupBy(trackedKeywords.serpKeywordId);
}

/**
 * A project's tracked keywords, paused ones included, whose text matches the
 * `ILIKE` pattern, with the unit they are measured as. The caller escapes the
 * pattern.
 */
export async function searchByProject(
  projectId: number,
  pattern: string,
  limit: number,
) {
  return db
    .select({
      id: trackedKeywords.cuid,
      keyword: trackedKeywords.keyword,
      device: serpKeywords.device,
      languageCode: serpKeywords.languageCode,
      locationCode: serpKeywords.locationCode,
      active: trackedKeywords.active,
    })
    .from(trackedKeywords)
    .innerJoin(serpKeywords, eq(trackedKeywords.serpKeywordId, serpKeywords.id))
    .where(
      and(
        eq(trackedKeywords.projectId, projectId),
        ilike(trackedKeywords.keyword, pattern),
      ),
    )
    .orderBy(asc(trackedKeywords.keyword), asc(trackedKeywords.id))
    .limit(limit);
}

/** Active trackings over the given projects. */
export async function countActiveByProjectIds(
  projectIds: number[],
): Promise<number> {
  if (projectIds.length === 0) return 0;
  const [row] = await db
    .select({ total: count() })
    .from(trackedKeywords)
    .where(
      and(
        inArray(trackedKeywords.projectId, projectIds),
        eq(trackedKeywords.active, true),
      ),
    );
  return Number(row?.total ?? 0);
}

/** Active trackings per project, one query for all given projects. */
export async function countActiveGroupedByProject(
  projectIds: number[],
): Promise<Array<{ projectId: number; total: number }>> {
  if (projectIds.length === 0) return [];
  const rows = await db
    .select({ projectId: trackedKeywords.projectId, total: count() })
    .from(trackedKeywords)
    .where(
      and(
        inArray(trackedKeywords.projectId, projectIds),
        eq(trackedKeywords.active, true),
      ),
    )
    .groupBy(trackedKeywords.projectId);
  return rows.map((row) => ({
    projectId: row.projectId,
    total: Number(row.total),
  }));
}
