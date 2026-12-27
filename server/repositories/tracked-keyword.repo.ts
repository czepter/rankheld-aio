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
  accountQuotas,
  projects,
  serpKeywords,
  trackedKeywords,
} from "#server/db/schema.postgres";
import { viewerSerpDepth } from "#server/repositories/account-quota.repo";
import { subtractDaysIso } from "#server/utils/date-window";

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

/** A project's tracked keyword by its internal id; the id of a stored row of another feature. */
export async function findByProjectAndId(
  projectId: number,
  id: number,
): Promise<TrackedKeywordRow | undefined> {
  const rows = await db
    .select()
    .from(trackedKeywords)
    .where(
      and(eq(trackedKeywords.projectId, projectId), eq(trackedKeywords.id, id)),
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

/** Keywords assigned to one of these pages, active ones first, then oldest. */
export async function listByTargetPageIds(
  projectId: number,
  pageIds: number[],
): Promise<{ pageId: number; keyword: string }[]> {
  if (pageIds.length === 0) return [];
  const rows = await db
    .select({
      pageId: trackedKeywords.targetPageId,
      keyword: trackedKeywords.keyword,
    })
    .from(trackedKeywords)
    .where(
      and(
        eq(trackedKeywords.projectId, projectId),
        inArray(trackedKeywords.targetPageId, pageIds),
      ),
    )
    .orderBy(desc(trackedKeywords.active), asc(trackedKeywords.id));

  return rows.map((row) => ({ pageId: row.pageId!, keyword: row.keyword }));
}

/** Every tracked keyword (active or not) over the given projects, one query. */
export async function listByProjectIds(
  projectIds: readonly number[],
): Promise<TrackedKeywordRow[]> {
  if (projectIds.length === 0) return [];
  return db
    .select()
    .from(trackedKeywords)
    .where(inArray(trackedKeywords.projectId, [...projectIds]));
}

/** A tracked keyword by its internal id, whichever project it belongs to. */
export async function findById(id: number): Promise<TrackedKeywordRow | null> {
  const rows = await db
    .select()
    .from(trackedKeywords)
    .where(eq(trackedKeywords.id, id))
    .limit(1);
  return rows[0] ?? null;
}

/** Every tracking of every project a person owns: what their quota is made of. */
export async function listQuotaRowsByOwner(userId: string): Promise<
  {
    projectId: number;
    cuid: string;
    active: boolean;
    fetchFrequency: string;
  }[]
> {
  return db
    .select({
      projectId: trackedKeywords.projectId,
      cuid: trackedKeywords.cuid,
      active: trackedKeywords.active,
      fetchFrequency: trackedKeywords.fetchFrequency,
    })
    .from(trackedKeywords)
    .innerJoin(projects, eq(trackedKeywords.projectId, projects.id))
    .where(eq(projects.userId, userId));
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
 * `fetchFrequency` of every *active* tracked keyword referencing any of the
 * given technical units. Consumed by `recomputeSerpKeywordFrequencies`.
 * Returns `[]` without querying when `serpKeywordIds` is empty.
 */
export async function listActiveFetchFrequenciesBySerpKeywordIds(
  serpKeywordIds: readonly number[],
): Promise<{ serpKeywordId: number; fetchFrequency: string }[]> {
  if (serpKeywordIds.length === 0) return [];
  return db
    .select({
      serpKeywordId: trackedKeywords.serpKeywordId,
      fetchFrequency: trackedKeywords.fetchFrequency,
    })
    .from(trackedKeywords)
    .where(
      and(
        inArray(trackedKeywords.serpKeywordId, [...serpKeywordIds]),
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
 * Count of a project's own tracked keywords matching `cuids`. Consumed by
 * `bulkUpdateTrackedKeywords` when a patch resolves to `{}` so the returned
 * count matches owned rows without issuing an empty `UPDATE ... SET {}`.
 * Returns `0` without querying when `cuids` is empty.
 */
export async function countByProjectAndCuids(
  projectId: number,
  cuids: readonly string[],
): Promise<number> {
  if (cuids.length === 0) return 0;
  const [row] = await db
    .select({ total: count() })
    .from(trackedKeywords)
    .where(
      and(
        eq(trackedKeywords.projectId, projectId),
        inArray(trackedKeywords.cuid, [...cuids]),
      ),
    );
  return Number(row?.total ?? 0);
}

/**
 * Partial bulk update scoped to a project's own tracked keywords (`cuid IN
 * cuids AND projectId = projectId`, silently ignoring foreign/unknown cuids).
 * Reuses `withActivatedAt` so activating rows stamps `activated_at` only on
 * false -> true transitions. Returns `{ id, serpKeywordId }` for each updated
 * row. No-ops without querying when `cuids` or `patch` is empty.
 */
export async function bulkUpdateByProjectAndCuids(
  projectId: number,
  cuids: readonly string[],
  patch: TrackedKeywordPatch,
): Promise<{ id: number; serpKeywordId: number }[]> {
  if (cuids.length === 0 || Object.keys(patch).length === 0) return [];
  return db
    .update(trackedKeywords)
    .set(withActivatedAt(patch))
    .where(
      and(
        eq(trackedKeywords.projectId, projectId),
        inArray(trackedKeywords.cuid, [...cuids]),
      ),
    )
    .returning({
      id: trackedKeywords.id,
      serpKeywordId: trackedKeywords.serpKeywordId,
    });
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
  if (cuids.length === 0) return [];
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
 * ADDITIVE (sub-project 5, workers-onto-service-layer): `update`'s sibling
 * with `.returning({id, serpKeywordId})`, for
 * server/api/admin/dataforseo/tracked-keywords/[id].patch.ts — the one
 * endpoint that addresses a tracked keyword by its raw numeric id (no
 * project cuid, no `requireProjectAccess`) and needs the affected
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

/**
 * Projects that actively track each of the given units, right now. Consumed by
 * the cost ledger when a task is posted: every project listed here is charged
 * for the task. A paused tracking is not listed.
 */
export async function listActiveTrackersBySerpKeywordIds(
  serpKeywordIds: number[],
): Promise<{ serpKeywordId: number; projectId: number; ownerId: string }[]> {
  if (serpKeywordIds.length === 0) return [];
  return db
    .selectDistinct({
      serpKeywordId: trackedKeywords.serpKeywordId,
      projectId: trackedKeywords.projectId,
      ownerId: projects.userId,
    })
    .from(trackedKeywords)
    .innerJoin(projects, eq(trackedKeywords.projectId, projects.id))
    .where(
      and(
        inArray(trackedKeywords.serpKeywordId, serpKeywordIds),
        eq(trackedKeywords.active, true),
      ),
    );
}

/**
 * Projects that actively track a keyword in one location and language, on any
 * device. A search-volume task covers exactly these.
 */
export async function listActiveTrackersByKeywordUnit(
  unit: { locationCode: number; languageCode: string },
  normalizedKeywords: string[],
): Promise<
  { normalizedKeyword: string; projectId: number; ownerId: string }[]
> {
  if (normalizedKeywords.length === 0) return [];
  return db
    .selectDistinct({
      normalizedKeyword: serpKeywords.normalizedKeyword,
      projectId: trackedKeywords.projectId,
      ownerId: projects.userId,
    })
    .from(trackedKeywords)
    .innerJoin(serpKeywords, eq(trackedKeywords.serpKeywordId, serpKeywords.id))
    .innerJoin(projects, eq(trackedKeywords.projectId, projects.id))
    .where(
      and(
        eq(serpKeywords.locationCode, unit.locationCode),
        eq(serpKeywords.languageCode, unit.languageCode),
        inArray(serpKeywords.normalizedKeyword, normalizedKeywords),
        eq(trackedKeywords.active, true),
      ),
    );
}

/** One tracking the daily run still has to pay for. */
export type PlannedRankingRow = {
  ownerId: string;
  projectId: number;
  serpKeywordId: number;
  normalizedKeyword: string;
  /** The unit's resolved cadence: every tracker is charged at every post. */
  fetchFrequency: string;
  lastEnqueuedAt: Date | null;
  /** The owner's own SERP depth; null: the instance value. */
  serpDepth: number | null;
};

/** Every active tracking on an active unit in the projects these accounts own. */
export async function listPlannedRankingRows(
  ownerIds: readonly string[],
): Promise<PlannedRankingRow[]> {
  if (ownerIds.length === 0) return [];
  return db
    .select({
      ownerId: projects.userId,
      projectId: trackedKeywords.projectId,
      serpKeywordId: trackedKeywords.serpKeywordId,
      normalizedKeyword: serpKeywords.normalizedKeyword,
      fetchFrequency: serpKeywords.fetchFrequency,
      lastEnqueuedAt: serpKeywords.lastEnqueuedAt,
      serpDepth: accountQuotas.serpDepth,
    })
    .from(trackedKeywords)
    .innerJoin(serpKeywords, eq(trackedKeywords.serpKeywordId, serpKeywords.id))
    .innerJoin(projects, eq(trackedKeywords.projectId, projects.id))
    .leftJoin(accountQuotas, eq(accountQuotas.userId, projects.userId))
    .where(
      and(
        inArray(projects.userId, [...ownerIds]),
        eq(trackedKeywords.active, true),
        eq(serpKeywords.active, true),
      ),
    );
}

/**
 * Each technical unit with each distinct root URL of the projects tracking it
 * (paused trackings included: a project that resumes finds its history ready).
 * `serpKeywordIds` limits it to those units; omitted, it is every tracked unit.
 * Consumed by the own-position writes and the backfill, which derive the
 * domains from the root URLs.
 */
export async function listUnitRootUrls(
  serpKeywordIds?: readonly number[],
): Promise<{ serpKeywordId: number; rootUrl: string }[]> {
  if (serpKeywordIds && serpKeywordIds.length === 0) return [];
  return db
    .selectDistinct({
      serpKeywordId: trackedKeywords.serpKeywordId,
      rootUrl: projects.rootUrl,
    })
    .from(trackedKeywords)
    .innerJoin(projects, eq(trackedKeywords.projectId, projects.id))
    .where(
      serpKeywordIds
        ? inArray(trackedKeywords.serpKeywordId, [...serpKeywordIds])
        : undefined,
    )
    .orderBy(asc(trackedKeywords.serpKeywordId));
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

/**
 * The trackings of these normalised keyword texts (paused ones included), best
 * first: active before paused, then oldest. A text can be tracked once per
 * device and market, so it can appear more than once.
 */
export async function listRefsByNormalizedKeywords(
  projectId: number,
  normalizedKeywords: string[],
): Promise<{ cuid: string; normalizedKeyword: string; active: boolean }[]> {
  if (normalizedKeywords.length === 0) return [];
  return db
    .select({
      cuid: trackedKeywords.cuid,
      normalizedKeyword: trackedKeywords.normalizedKeyword,
      active: trackedKeywords.active,
    })
    .from(trackedKeywords)
    .where(
      and(
        eq(trackedKeywords.projectId, projectId),
        inArray(trackedKeywords.normalizedKeyword, normalizedKeywords),
      ),
    )
    .orderBy(desc(trackedKeywords.active), asc(trackedKeywords.id));
}

/**
 * The active trackings of one keyword text of a project, one per device and
 * market, with the unit they are measured as. `normalizedKeyword` is the
 * normalised text (`normalizeSerpKeyword`), the same one Search Console
 * queries are matched with. Newest first, so a caller that needs one per
 * device takes the first it sees.
 */
export async function listActiveUnitsByNormalizedKeyword(
  projectId: number,
  normalizedKeyword: string,
) {
  return db
    .select({
      id: trackedKeywords.cuid,
      serpKeywordId: trackedKeywords.serpKeywordId,
      keyword: trackedKeywords.keyword,
      device: serpKeywords.device,
      locationCode: serpKeywords.locationCode,
      languageCode: serpKeywords.languageCode,
    })
    .from(trackedKeywords)
    .innerJoin(serpKeywords, eq(trackedKeywords.serpKeywordId, serpKeywords.id))
    .where(
      and(
        eq(trackedKeywords.projectId, projectId),
        eq(trackedKeywords.normalizedKeyword, normalizedKeyword),
        eq(trackedKeywords.active, true),
      ),
    )
    .orderBy(desc(trackedKeywords.createdAt), desc(trackedKeywords.id));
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

/* ── Recommendations (Maßnahmen) ─────────────────────────────────────────── */

export type TrackedKeywordRankState = {
  cuid: string;
  keyword: string;
  /** Newest measured day (`YYYY-MM-DD`); null when never measured. */
  measuredAt: string | null;
  rank: number | null;
  /** Own rank at the measurement before the newest one. */
  previousRank: number | null;
  /** Own rank at the newest measurement at least 7 days before the newest. */
  weekAgoRank: number | null;
  /** Organic results from position 5 up to the own rank. */
  aboveCount: number | null;
  localPack: boolean | null;
  serpKeywordId: number;
  /** Of the newest measured day: they say how far its list reached. */
  resultCount: number | null;
  seResultsCount: number | null;
};

/** How far back the rank states look for a measurement. */
const RANK_STATE_LOOKBACK_DAYS = 90;

/** `domain` of an organic item belongs to the project's domain. */
const ownItem = (domain: string) => sql`
  (regexp_replace(lower(e->>'domain'), '^www\\.', '') = ${domain}
   OR right(regexp_replace(lower(e->>'domain'), '^www\\.', ''), ${domain.length + 1}) = ${"." + domain})
`;

/**
 * Where each active tracked keyword of the project stands: own rank at the
 * newest measurement, the one before, and about a week back, read from the
 * stored SERP in SQL. One statement for the whole project.
 *
 * A day without organic items (an empty or failed fetch) is not a
 * measurement: it is skipped, so it cannot read as "dropped out of the top".
 */
export async function listRankStates(
  projectId: number,
  domain: string,
  now: Date = new Date(),
): Promise<TrackedKeywordRankState[]> {
  const own = ownItem(domain.toLowerCase());
  // The project sees positions down to its owner's current depth (RANKH-106).
  const depth = await viewerSerpDepth(projectId);
  const visible = sql`(e->>'rank')::int <= ${depth}`;
  // A day the project was not charged for is hidden from it, here as in every
  // other project-scoped read of the stored SERPs (`serp_day_withheld`).
  const notWithheld = sql`NOT EXISTS (
    SELECT 1 FROM serp_day_withheld w
    WHERE w.project_id = ${projectId}
      AND w.serp_keyword_id = r.serp_keyword_id
      AND w.date = r.date)`;
  // A literal lower bound lets the planner leave old chunks out.
  const since = subtractDaysIso(
    now.toISOString().slice(0, 10),
    RANK_STATE_LOOKBACK_DAYS,
  );
  const rows = await db.execute(sql`
    SELECT
      t.cuid,
      t.keyword,
      cur.date::text AS "measuredAt",
      t.serp_keyword_id AS "serpKeywordId",
      cur.result_count AS "resultCount",
      cur.se_results_count AS "seResultsCount",
      cr.rank AS rank,
      pr.rank AS "previousRank",
      wr.rank AS "weekAgoRank",
      CASE WHEN cr.rank IS NULL THEN NULL ELSE (
        SELECT COUNT(*)::int FROM jsonb_array_elements(cur.items) e
        WHERE (e->>'rank')::int >= 5 AND (e->>'rank')::int < cr.rank
      ) END AS "aboveCount",
      CASE WHEN cur.date IS NULL THEN NULL
        ELSE cur.features @> ARRAY['local_pack']::text[] END AS "localPack"
    FROM tracked_keywords t
    LEFT JOIN LATERAL (
      SELECT r.date, r.items, r.features, r.result_count, r.se_results_count
      FROM serp_rankings r
      WHERE r.serp_keyword_id = t.serp_keyword_id
        AND r.date >= ${since}::date
        AND jsonb_array_length(r.items) > 0
        AND ${notWithheld}
      ORDER BY r.date DESC LIMIT 1
    ) cur ON true
    LEFT JOIN LATERAL (
      SELECT r.items FROM serp_rankings r
      WHERE r.serp_keyword_id = t.serp_keyword_id AND r.date < cur.date
        AND r.date >= ${since}::date
        AND jsonb_array_length(r.items) > 0
        AND ${notWithheld}
      ORDER BY r.date DESC LIMIT 1
    ) prev ON true
    LEFT JOIN LATERAL (
      SELECT r.items FROM serp_rankings r
      WHERE r.serp_keyword_id = t.serp_keyword_id AND r.date <= cur.date - 7
        AND r.date >= ${since}::date
        AND jsonb_array_length(r.items) > 0
        AND ${notWithheld}
      ORDER BY r.date DESC LIMIT 1
    ) wk ON true
    LEFT JOIN LATERAL (
      SELECT MIN((e->>'rank')::int) AS rank
      FROM jsonb_array_elements(cur.items) e WHERE ${own} AND ${visible}
    ) cr ON true
    LEFT JOIN LATERAL (
      SELECT MIN((e->>'rank')::int) AS rank
      FROM jsonb_array_elements(prev.items) e WHERE ${own} AND ${visible}
    ) pr ON true
    LEFT JOIN LATERAL (
      SELECT MIN((e->>'rank')::int) AS rank
      FROM jsonb_array_elements(wk.items) e WHERE ${own} AND ${visible}
    ) wr ON true
    WHERE t.project_id = ${projectId} AND t.active
    ORDER BY t.id
  `);

  return rows as unknown as TrackedKeywordRankState[];
}

/**
 * The normalised keywords, out of `normalizedKeywords`, that this project
 * tracks in this market (any device, paused or not). One query per 1,000
 * keywords. A tracking that RANKH-47 archives will need `archived_at IS NULL`
 * here: this is the one place that decides "tracked" for keyword research.
 */
export async function listTrackedInMarket(
  projectId: number,
  locationCode: number,
  languageCode: string,
  normalizedKeywords: string[],
): Promise<Set<string>> {
  const tracked = new Set<string>();
  for (let i = 0; i < normalizedKeywords.length; i += 1000) {
    const rows = await db
      .selectDistinct({ normalizedKeyword: serpKeywords.normalizedKeyword })
      .from(trackedKeywords)
      .innerJoin(
        serpKeywords,
        eq(serpKeywords.id, trackedKeywords.serpKeywordId),
      )
      .where(
        and(
          eq(trackedKeywords.projectId, projectId),
          eq(serpKeywords.locationCode, locationCode),
          eq(serpKeywords.languageCode, languageCode),
          inArray(
            serpKeywords.normalizedKeyword,
            normalizedKeywords.slice(i, i + 1000),
          ),
        ),
      );
    for (const row of rows) tracked.add(row.normalizedKeyword);
  }
  return tracked;
}

/**
 * The distinct (keyword, market) pairs of a project's trackings, any device:
 * the whole project, or the trackings with the given ids (ids of another
 * project match nothing). The source of the tracked metric refresh (RANKH-50).
 * RANKH-47 archives trackings with `archived_at`; archived ones are not
 * refreshed, so `AND t.archived_at IS NULL` joins here with that column.
 */
export async function listMarketKeys(
  projectId: number,
  ids: number[] | null,
): Promise<
  { normalizedKeyword: string; locationCode: number; languageCode: string }[]
> {
  const select = {
    normalizedKeyword: serpKeywords.normalizedKeyword,
    locationCode: serpKeywords.locationCode,
    languageCode: serpKeywords.languageCode,
  };
  if (ids === null) {
    return db
      .selectDistinct(select)
      .from(trackedKeywords)
      .innerJoin(
        serpKeywords,
        eq(serpKeywords.id, trackedKeywords.serpKeywordId),
      )
      .where(eq(trackedKeywords.projectId, projectId));
  }
  const keys = new Map<
    string,
    { normalizedKeyword: string; locationCode: number; languageCode: string }
  >();
  for (let i = 0; i < ids.length; i += 5000) {
    const rows = await db
      .selectDistinct(select)
      .from(trackedKeywords)
      .innerJoin(
        serpKeywords,
        eq(serpKeywords.id, trackedKeywords.serpKeywordId),
      )
      .where(
        and(
          eq(trackedKeywords.projectId, projectId),
          inArray(trackedKeywords.id, ids.slice(i, i + 5000)),
        ),
      );
    for (const row of rows) {
      keys.set(
        `${row.locationCode}|${row.languageCode}|${row.normalizedKeyword}`,
        row,
      );
    }
  }
  return [...keys.values()];
}
