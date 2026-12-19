import {
  and,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm";

import { db } from "#server/db";
import {
  gscDailyPage,
  gscDailyQuery,
  performanceAnnotationKeywords,
  performanceAnnotationPages,
  performanceAnnotations,
} from "#server/db/schema.postgres";

/**
 * Most functions below that write to more than one of
 * `performance_annotations` / `performance_annotation_keywords` /
 * `performance_annotation_pages` accept an optional `executor` (defaulting
 * to the module `db`) so a caller can pass a `db.transaction(...)` callback's
 * transaction handle through instead, rather than this repository opening a
 * transaction itself.
 *
 * `createWithLinks` and `updateWithLinks` (below) are the one exception: they
 * open the transaction themselves. That is deliberate, not a layering
 * violation — the REST annotation write path
 * (server/services/annotations/writes.ts, relocated from
 * server/utils/project-performance-annotations.ts) wraps its three-table
 * write in one transaction, but services may not import `#server/db` (see
 * the layering ESLint rule), so the transaction has to be opened here. The
 * MCP write path (server/utils/mcp/tools/handlers.ts) does NOT call either
 * function — it stays non-transactional, so a partial write is currently
 * possible there. This repository preserves both behaviors rather than
 * picking one.
 */
// `Omit<..., "$client">` rather than `typeof db` outright: `db.transaction`'s
// callback receives a `PgTransaction` handle, which has every query method
// this file's `executor`-accepting functions use (insert/update/delete) but
// lacks `$client` (the raw postgres-js connection, only present on the
// top-level `db`). Typing `Executor` as `typeof db` verbatim makes passing a
// transaction handle to those functions a type error even though it works at
// runtime — this omission is what actually reflects "anything queryable",
// which is all these functions need.
type Executor = Omit<typeof db, "$client">;

export type AnnotationRow = typeof performanceAnnotations.$inferSelect;
export type NewAnnotationRow = typeof performanceAnnotations.$inferInsert;
export type AnnotationKeywordLinkRow =
  typeof performanceAnnotationKeywords.$inferSelect;
export type AnnotationPageLinkRow =
  typeof performanceAnnotationPages.$inferSelect;

/**
 * What the notes of a project (chart marks, note list, timeline) may show: an
 * open measure is a task, not yet an event, so only a measure that is done
 * counts. A measure without a status is open, which `status = 'done'` already
 * leaves out (NULL is not true).
 */
export const shownAsNote = or(
  ne(performanceAnnotations.kind, "measure"),
  eq(performanceAnnotations.status, "done"),
)!;

export type AnnotationDailyRow = {
  target: string;
  date: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
};

/**
 * `performance_annotation_keywords` ids linked to the given keyword text.
 * Consumed by server/utils/project-performance-annotations.ts's
 * `loadLinkedAnnotationIds` to intersect the keyword and page filters of
 * `GET /annotations`.
 */
export async function listAnnotationIdsByKeyword(
  keyword: string,
): Promise<Array<{ annotationId: number }>> {
  return db
    .select({ annotationId: performanceAnnotationKeywords.annotationId })
    .from(performanceAnnotationKeywords)
    .where(eq(performanceAnnotationKeywords.keyword, keyword));
}

/**
 * `performance_annotation_pages` ids linked to the given page text. Same
 * caller/rationale as `listAnnotationIdsByKeyword`.
 */
export async function listAnnotationIdsByPage(
  page: string,
): Promise<Array<{ annotationId: number }>> {
  return db
    .select({ annotationId: performanceAnnotationPages.annotationId })
    .from(performanceAnnotationPages)
    .where(eq(performanceAnnotationPages.page, page));
}

/**
 * Annotations for a project, optionally bounded by an inclusive date range
 * and/or narrowed to a specific id set (the keyword/page filter
 * intersection). Returns `[]` without querying when `annotationIds` is
 * provided as an empty array — mirrors
 * server/utils/project-performance-annotations.ts's
 * `loadProjectAnnotations` short-circuit for "filter matched nothing".
 */
export async function listByProject(
  projectId: number,
  filters: {
    startDate?: string | null;
    endDate?: string | null;
    annotationIds?: number[] | null;
  } = {},
): Promise<AnnotationRow[]> {
  if (filters.annotationIds !== null && filters.annotationIds?.length === 0) {
    return [];
  }

  const conditions = [
    eq(performanceAnnotations.projectId, projectId),
    shownAsNote,
  ];
  if (filters.startDate) {
    conditions.push(gte(performanceAnnotations.date, filters.startDate));
  }
  if (filters.endDate) {
    conditions.push(lte(performanceAnnotations.date, filters.endDate));
  }
  if (filters.annotationIds) {
    conditions.push(inArray(performanceAnnotations.id, filters.annotationIds));
  }

  return db
    .select()
    .from(performanceAnnotations)
    .where(and(...conditions));
}

/**
 * Most recent `limit` annotations for a project, newest date first.
 * Consumed by `loadProjectAnnotationTimeline` for `GET
 * /annotations/timeline`.
 */
export async function listByProjectOrderedByDateDesc(
  projectId: number,
  limit: number,
): Promise<AnnotationRow[]> {
  return db
    .select()
    .from(performanceAnnotations)
    .where(and(eq(performanceAnnotations.projectId, projectId), shownAsNote))
    .orderBy(desc(performanceAnnotations.date))
    .limit(limit);
}

/**
 * Total annotation count for a project, independent of the timeline's
 * `limit`. Consumed by `loadProjectAnnotationTimeline`'s summary `total`.
 */
export async function countByProject(projectId: number): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(performanceAnnotations)
    .where(and(eq(performanceAnnotations.projectId, projectId), shownAsNote));

  return Number(row?.total ?? 0);
}

/**
 * User+project-scoped annotation page, newest date/id first, optionally
 * narrowed by `kind` and paged by a compound `(date, id)` cursor. Consumed by
 * the MCP `annotationRepository.listAnnotationTimelineForUser`
 * (`rankheld_get_annotation_timeline`). Callers wanting an extra "is there a
 * next page" row should pass `limit + 1` and slice, as the original code
 * did — this repository does not add that off-by-one itself.
 *
 * FIXED (post-merge review): the sort key is `(date, id)` but the cursor used
 * to carry only `id`, filtered with `lt(id, cursorId)`. That desynchronises
 * ordering from filtering whenever a user-supplied `date` doesn't co-order
 * with insertion id — e.g. an annotation backdated to an earlier date but
 * inserted later. The cursor now carries the last-seen `(date, id)` pair and
 * the filter is the matching compound "strictly after this row in
 * `(date desc, id desc)` order" predicate: `date < cursor.date`, OR `date =
 * cursor.date AND id < cursor.id`. Ordering itself (`date` desc, `id` desc)
 * is unchanged — only the cursor's shape and the filter changed.
 */
export async function listByProjectAndUserPaged(
  projectId: number,
  userId: string,
  options: {
    kind?: string | null;
    cursor?: { date: string; id: number } | null;
    limit: number;
  },
): Promise<AnnotationRow[]> {
  const conditions = [
    eq(performanceAnnotations.userId, userId),
    eq(performanceAnnotations.projectId, projectId),
  ];
  if (options.kind) {
    conditions.push(eq(performanceAnnotations.kind, options.kind));
  }
  if (options.cursor && Number.isFinite(options.cursor.id)) {
    const { date, id } = options.cursor;
    conditions.push(
      or(
        lt(performanceAnnotations.date, date),
        and(
          eq(performanceAnnotations.date, date),
          lt(performanceAnnotations.id, id),
        ),
      )!,
    );
  }

  return db
    .select()
    .from(performanceAnnotations)
    .where(and(...conditions))
    .orderBy(desc(performanceAnnotations.date), desc(performanceAnnotations.id))
    .limit(options.limit);
}

/**
 * The project's "measure" kind annotations (the MCP measure board), newest
 * update first. Consumed by
 * `annotationRepository.listMeasureBoardForUser`
 * (`rankheld_get_measure_board`).
 */
export async function listMeasuresByProjectAndUser(
  projectId: number,
  userId: string,
  limit: number,
): Promise<AnnotationRow[]> {
  return db
    .select()
    .from(performanceAnnotations)
    .where(
      and(
        eq(performanceAnnotations.userId, userId),
        eq(performanceAnnotations.projectId, projectId),
        eq(performanceAnnotations.kind, "measure"),
      ),
    )
    .orderBy(
      desc(performanceAnnotations.updatedAt),
      desc(performanceAnnotations.id),
    )
    .limit(limit);
}

/**
 * The single annotation matching a client-supplied idempotency key, scoped
 * to project+user. Consumed by
 * `annotationRepository.findAnnotationByIdempotencyKey` so
 * `rankheld_create_annotation` can be retried safely.
 */
export async function findByIdempotencyKey(
  projectId: number,
  userId: string,
  idempotencyKey: string,
): Promise<AnnotationRow | undefined> {
  const [row] = await db
    .select()
    .from(performanceAnnotations)
    .where(
      and(
        eq(performanceAnnotations.userId, userId),
        eq(performanceAnnotations.projectId, projectId),
        eq(performanceAnnotations.idempotencyKey, idempotencyKey),
      ),
    )
    .limit(1);

  return row;
}

/**
 * Keyword links for a set of annotation ids. Returns `[]` without querying
 * when `annotationIds` is empty — both `buildAnnotationResponses` (REST) and
 * `annotationTargets` (MCP) call this with `[]` when the input row set is
 * empty.
 */
export async function listKeywordLinksByAnnotationIds(
  annotationIds: number[],
): Promise<AnnotationKeywordLinkRow[]> {
  if (annotationIds.length === 0) return [];

  return db
    .select()
    .from(performanceAnnotationKeywords)
    .where(inArray(performanceAnnotationKeywords.annotationId, annotationIds));
}

/**
 * Page links for a set of annotation ids. Same rationale as
 * `listKeywordLinksByAnnotationIds`.
 */
export async function listPageLinksByAnnotationIds(
  annotationIds: number[],
): Promise<AnnotationPageLinkRow[]> {
  if (annotationIds.length === 0) return [];

  return db
    .select()
    .from(performanceAnnotationPages)
    .where(inArray(performanceAnnotationPages.annotationId, annotationIds));
}

/** Inserts one annotation row and returns it in full. */
export async function insert(
  values: NewAnnotationRow,
  executor: Executor = db,
): Promise<AnnotationRow> {
  const rows = await executor
    .insert(performanceAnnotations)
    .values(values)
    .returning();

  return rows[0]!;
}

/**
 * Plain keyword-link insert (no conflict handling) — matches the MCP
 * `createAnnotationForUser`/`updateAnnotationForUser` behavior, which throws
 * on a duplicate `(annotationId, keyword)` pair rather than silently
 * dropping it. No-ops on an empty `keywords` array without querying.
 */
export async function insertKeywordLinks(
  annotationId: number,
  keywords: string[],
  executor: Executor = db,
): Promise<void> {
  if (keywords.length === 0) return;

  await executor
    .insert(performanceAnnotationKeywords)
    .values(keywords.map((keyword) => ({ annotationId, keyword })));
}

/**
 * Keyword-link insert that silently drops duplicate `(annotationId,
 * keyword)` pairs — matches the REST
 * `createProjectAnnotationForUser`/`updateProjectAnnotationForUser`
 * behavior in server/utils/project-performance-annotations.ts. No-ops on an
 * empty `keywords` array without querying.
 */
export async function insertKeywordLinksIgnoringDuplicates(
  annotationId: number,
  keywords: string[],
  executor: Executor = db,
): Promise<void> {
  if (keywords.length === 0) return;

  await executor
    .insert(performanceAnnotationKeywords)
    .values(keywords.map((keyword) => ({ annotationId, keyword })))
    .onConflictDoNothing();
}

/** Plain page-link insert — see `insertKeywordLinks`. */
export async function insertPageLinks(
  annotationId: number,
  pages: string[],
  executor: Executor = db,
): Promise<void> {
  if (pages.length === 0) return;

  await executor
    .insert(performanceAnnotationPages)
    .values(pages.map((page) => ({ annotationId, page })));
}

/** Conflict-ignoring page-link insert — see `insertKeywordLinksIgnoringDuplicates`. */
export async function insertPageLinksIgnoringDuplicates(
  annotationId: number,
  pages: string[],
  executor: Executor = db,
): Promise<void> {
  if (pages.length === 0) return;

  await executor
    .insert(performanceAnnotationPages)
    .values(pages.map((page) => ({ annotationId, page })))
    .onConflictDoNothing();
}

/** Deletes every keyword link for an annotation. */
export async function deleteKeywordLinks(
  annotationId: number,
  executor: Executor = db,
): Promise<void> {
  await executor
    .delete(performanceAnnotationKeywords)
    .where(eq(performanceAnnotationKeywords.annotationId, annotationId));
}

/** Deletes every page link for an annotation. */
export async function deletePageLinks(
  annotationId: number,
  executor: Executor = db,
): Promise<void> {
  await executor
    .delete(performanceAnnotationPages)
    .where(eq(performanceAnnotationPages.annotationId, annotationId));
}

/**
 * Updates an annotation matched by `(cuid, projectId, userId)` together —
 * the REST `updateProjectAnnotationForUser` write shape. Returns `undefined`
 * when no row matched (wrong cuid, wrong project, or not owned by this
 * user), which the caller turns into a 404.
 */
export async function updateByCuidProjectUser(
  input: {
    cuid: string;
    projectId: number;
    userId: string;
    date: string;
    note: string;
    updatedAt: Date;
  },
  executor: Executor = db,
): Promise<AnnotationRow | undefined> {
  const rows = await executor
    .update(performanceAnnotations)
    .set({ date: input.date, note: input.note, updatedAt: input.updatedAt })
    .where(
      and(
        eq(performanceAnnotations.cuid, input.cuid),
        eq(performanceAnnotations.projectId, input.projectId),
        eq(performanceAnnotations.userId, input.userId),
      ),
    )
    .returning();

  return rows[0];
}

/**
 * Updates an annotation matched by `(cuid, userId, projectId)` — the MCP
 * `updateAnnotationForUser` write shape.
 * `patch` is the exact partial column set the caller wants changed (already
 * assembled — this repository does not infer which fields to touch), with the
 * one exception of `updatedAt`, which this function stamps itself. The caller
 * used to pass `sql`now()`` in the patch, which meant the MCP annotation
 * service was the only file in server/services holding a Drizzle import, and
 * it needed an `as unknown as Date` cast to get a SQL fragment past
 * `$inferInsert`'s `Date` type. Stamping here keeps the SQL in the layer that
 * owns it and makes the cast unnecessary. Unlike `updateByCuidProjectUser`
 * and `updateWithLinks`, which take an explicit `updatedAt` from the caller,
 * no caller of this function ever supplied one.
 * Returns `undefined` when no row matched.
 */
export async function updateByCuidAndUser(
  input: {
    cuid: string;
    userId: string;
    projectId: number;
    patch: Partial<NewAnnotationRow>;
  },
  executor: Executor = db,
): Promise<AnnotationRow | undefined> {
  const rows = await executor
    .update(performanceAnnotations)
    .set({ ...input.patch, updatedAt: sql`now()` })
    .where(
      and(
        eq(performanceAnnotations.userId, input.userId),
        eq(performanceAnnotations.cuid, input.cuid),
        eq(performanceAnnotations.projectId, input.projectId),
      ),
    )
    .returning();

  return rows[0];
}

/**
 * Per-day `gsc_daily_query` rows (target = query text) for a fixed set of
 * property ids and query texts, bounded in SQL by `[startDate, endDate]` —
 * `gsc_daily_query` is a TimescaleDB hypertable chunked by `date`, so the
 * bound must stay a SQL predicate rather than a JS filter (see
 * server/repositories/gsc-daily-query.repo.ts). Consumed by
 * server/utils/project-performance-annotations.ts's `loadTimelineDailyRows`
 * to build the before/after evaluation window for each annotation's linked
 * keywords. Returns `[]` without querying when `propertyIds` or `targets` is
 * empty.
 */
export async function keywordDailyRowsForTargets(
  propertyIds: number[],
  targets: string[],
  startDate: string,
  endDate: string,
): Promise<AnnotationDailyRow[]> {
  if (propertyIds.length === 0 || targets.length === 0) return [];

  return (await db
    .select({
      target: gscDailyQuery.query,
      date: gscDailyQuery.date,
      clicks: gscDailyQuery.clicks,
      impressions: gscDailyQuery.impressions,
      position: gscDailyQuery.position,
    })
    .from(gscDailyQuery)
    .where(
      and(
        inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
        inArray(gscDailyQuery.query, targets),
        gte(gscDailyQuery.date, startDate),
        lte(gscDailyQuery.date, endDate),
      ),
    )) as AnnotationDailyRow[];
}

/**
 * Per-day `gsc_daily_page` rows (target = page url) for a fixed set of
 * property ids and page urls, bounded in SQL by `[startDate, endDate]`. Same
 * rationale and caller as `keywordDailyRowsForTargets`, for a project's
 * annotation page links instead of keyword links.
 */
/**
 * Atomic three-table create: insert the annotation, then its keyword and
 * page links, ignoring link-table duplicates — the REST
 * `createProjectAnnotationForUser` write shape from
 * server/utils/project-performance-annotations.ts, which wraps all three
 * writes in one `db.transaction(...)`. That transaction has to open
 * somewhere; the service layer above is not allowed to import `#server/db`
 * (see server/services/errors.ts and the layering ESLint rule), so it opens
 * here rather than in the caller, unlike this file's other multi-table
 * helpers which take an `executor` and assume the caller already opened one.
 * The MCP write path (server/utils/mcp/tools/handlers.ts) does NOT use this
 * function — it stays non-transactional per the docstring above.
 */
export async function createWithLinks(
  values: NewAnnotationRow,
  keywords: string[],
  pages: string[],
): Promise<AnnotationRow> {
  return db.transaction(async (tx) => {
    const annotation = await insert(values, tx);
    await insertKeywordLinksIgnoringDuplicates(annotation.id, keywords, tx);
    await insertPageLinksIgnoringDuplicates(annotation.id, pages, tx);
    return annotation;
  });
}

/**
 * Atomic update: updates the annotation row matched by `(cuid, projectId,
 * userId)`, and — only when a row matched — replaces its keyword and page
 * links wholesale (delete-all then insert, ignoring duplicates). Mirrors the
 * REST `updateProjectAnnotationForUser` transaction shape. Returns
 * `undefined` without touching the link tables when no annotation matched,
 * same as `updateByCuidProjectUser`.
 */
export async function updateWithLinks(
  input: {
    cuid: string;
    projectId: number;
    userId: string;
    date: string;
    note: string;
    updatedAt: Date;
  },
  keywords: string[],
  pages: string[],
): Promise<AnnotationRow | undefined> {
  return db.transaction(async (tx) => {
    const annotation = await updateByCuidProjectUser(input, tx);
    if (!annotation) return undefined;

    await deleteKeywordLinks(annotation.id, tx);
    await deletePageLinks(annotation.id, tx);
    await insertKeywordLinksIgnoringDuplicates(annotation.id, keywords, tx);
    await insertPageLinksIgnoringDuplicates(annotation.id, pages, tx);

    return annotation;
  });
}

export async function pageDailyRowsForTargets(
  propertyIds: number[],
  targets: string[],
  startDate: string,
  endDate: string,
): Promise<AnnotationDailyRow[]> {
  if (propertyIds.length === 0 || targets.length === 0) return [];

  return (await db
    .select({
      target: gscDailyPage.pageUrl,
      date: gscDailyPage.date,
      clicks: gscDailyPage.clicks,
      impressions: gscDailyPage.impressions,
      position: gscDailyPage.position,
    })
    .from(gscDailyPage)
    .where(
      and(
        inArray(gscDailyPage.projectGscPropertyId, propertyIds),
        inArray(gscDailyPage.pageUrl, targets),
        gte(gscDailyPage.date, startDate),
        lte(gscDailyPage.date, endDate),
      ),
    )) as AnnotationDailyRow[];
}

/* ---- Measures: notes with `kind = 'measure'` (see shared/types/measures.ts) ---- */

/** The measures of one user in one project. */
const ownMeasures = (projectId: number, userId: string) =>
  and(
    eq(performanceAnnotations.userId, userId),
    eq(performanceAnnotations.projectId, projectId),
    eq(performanceAnnotations.kind, "measure"),
  )!;

/** The project's measures, newest first, for the measures page. */
export async function listMeasuresNewestFirst(
  projectId: number,
  userId: string,
  limit: number,
): Promise<AnnotationRow[]> {
  return db
    .select()
    .from(performanceAnnotations)
    .where(ownMeasures(projectId, userId))
    .orderBy(
      desc(performanceAnnotations.createdAt),
      desc(performanceAnnotations.id),
    )
    .limit(limit);
}

/**
 * Measures that still need doing. A status the interface does not know reads
 * as `planned`, so it counts as active too.
 */
export async function countActiveMeasures(
  projectId: number,
  userId: string,
  closedStatuses: readonly string[],
): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(performanceAnnotations)
    .where(
      and(
        ownMeasures(projectId, userId),
        or(
          isNull(performanceAnnotations.status),
          notInArray(performanceAnnotations.status, [...closedStatuses]),
        ),
      ),
    );

  return Number(row?.total ?? 0);
}

/**
 * The day each finished measure of the project was done on, whoever made it:
 * the project is the owner's unit, so the caller checks ownership of it.
 */
export async function listDoneMeasureDaysByProject(
  projectId: number,
): Promise<string[]> {
  const rows = await db
    .select({ date: performanceAnnotations.date })
    .from(performanceAnnotations)
    .where(
      and(
        eq(performanceAnnotations.projectId, projectId),
        eq(performanceAnnotations.kind, "measure"),
        eq(performanceAnnotations.status, "done"),
      ),
    )
    .orderBy(performanceAnnotations.date);
  return rows.map((row) => row.date);
}

/**
 * Measures made from a gap of any comparison of one tracked keyword (its
 * cuid is part of the stored evidence), newest first.
 */
export async function listMeasuresByComparisonKeyword(
  projectId: number,
  userId: string,
  trackedKeywordCuid: string,
): Promise<AnnotationRow[]> {
  return db
    .select()
    .from(performanceAnnotations)
    .where(
      and(
        ownMeasures(projectId, userId),
        sql`${performanceAnnotations.evidence}->>'source' = 'page_comparison'`,
        sql`${performanceAnnotations.evidence}->>'trackedKeywordId' = ${trackedKeywordCuid}`,
      ),
    )
    .orderBy(
      desc(performanceAnnotations.createdAt),
      desc(performanceAnnotations.id),
    )
    .limit(500);
}

/**
 * Creates a measure with its links in one transaction. With an idempotency key
 * the insert skips a row that already holds it (the unique index decides, so
 * two parallel creates make one row) and the existing row comes back with
 * `created: false`.
 */
export async function createMeasureWithLinks(
  values: NewAnnotationRow,
  keywords: string[],
  pages: string[],
): Promise<{ row: AnnotationRow; created: boolean }> {
  return db.transaction(async (tx) => {
    /* A row that is no measure (a client turned it into a note) must not hold
       the key: it would be handed back as the measure. It loses the key. */
    if (values.idempotencyKey) {
      await tx
        .update(performanceAnnotations)
        .set({ idempotencyKey: null })
        .where(
          and(
            eq(performanceAnnotations.userId, values.userId),
            eq(performanceAnnotations.projectId, values.projectId),
            eq(performanceAnnotations.idempotencyKey, values.idempotencyKey),
            ne(performanceAnnotations.kind, "measure"),
          ),
        );
    }

    const [inserted] = await tx
      .insert(performanceAnnotations)
      .values(values)
      .onConflictDoNothing({
        target: [
          performanceAnnotations.userId,
          performanceAnnotations.projectId,
          performanceAnnotations.idempotencyKey,
        ],
      })
      .returning();

    if (!inserted) {
      const [existing] = await tx
        .select()
        .from(performanceAnnotations)
        .where(
          and(
            eq(performanceAnnotations.userId, values.userId),
            eq(performanceAnnotations.projectId, values.projectId),
            eq(
              performanceAnnotations.idempotencyKey,
              values.idempotencyKey ?? "",
            ),
            eq(performanceAnnotations.kind, "measure"),
          ),
        )
        .limit(1);
      if (!existing) throw new Error("Measure vanished after a conflict");
      return { row: existing, created: false };
    }

    await insertKeywordLinksIgnoringDuplicates(inserted.id, keywords, tx);
    await insertPageLinksIgnoringDuplicates(inserted.id, pages, tx);
    return { row: inserted, created: true };
  });
}

/**
 * Updates one measure and, only for the sides supplied, replaces its links, in
 * one transaction. The row is locked first and `buildPatch` sees the stored
 * values, so two edits of title and description cannot overwrite each other.
 * `buildPatch` may throw to refuse the change; nothing is written then.
 * Returns `undefined` when there is no such measure.
 */
export async function patchMeasureWithLinks(input: {
  cuid: string;
  projectId: number;
  userId: string;
  buildPatch: (current: AnnotationRow) => Partial<NewAnnotationRow>;
  keywords?: string[];
  pages?: string[];
}): Promise<AnnotationRow | undefined> {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(performanceAnnotations)
      .where(
        and(
          ownMeasures(input.projectId, input.userId),
          eq(performanceAnnotations.cuid, input.cuid),
        ),
      )
      .limit(1)
      .for("update");
    if (!current) return undefined;

    const [updated] = await tx
      .update(performanceAnnotations)
      .set({ ...input.buildPatch(current), updatedAt: sql`now()` })
      .where(eq(performanceAnnotations.id, current.id))
      .returning();

    if (input.keywords !== undefined) {
      await deleteKeywordLinks(current.id, tx);
      await insertKeywordLinksIgnoringDuplicates(
        current.id,
        input.keywords,
        tx,
      );
    }
    if (input.pages !== undefined) {
      await deletePageLinks(current.id, tx);
      await insertPageLinksIgnoringDuplicates(current.id, input.pages, tx);
    }

    return updated!;
  });
}

/** An annotation of any kind by cuid, scoped to project and user. */
export async function findByCuidProjectUser(
  projectId: number,
  userId: string,
  cuid: string,
): Promise<AnnotationRow | undefined> {
  const [row] = await db
    .select()
    .from(performanceAnnotations)
    .where(
      and(
        eq(performanceAnnotations.userId, userId),
        eq(performanceAnnotations.projectId, projectId),
        eq(performanceAnnotations.cuid, cuid),
      ),
    )
    .limit(1);

  return row;
}
