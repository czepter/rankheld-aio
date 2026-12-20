import * as annotationRepo from "#server/repositories/annotation.repo";
import { isoDay } from "#server/services/annotations/window";
import {
  findProjectAccessOrNull,
  requireProjectAccess,
} from "#server/services/projects/access";

/**
 * MCP-facing annotation service, relocated from
 * server/utils/mcp/tools/handlers.ts (sub-project 3, Task 5). Behavior is
 * unchanged from the original inline handlers.ts logic — see
 * server/repositories/annotation.repo.ts's module docstring for why this
 * stays deliberately NON-transactional with throwing (not
 * conflict-ignoring) link inserts, unlike the REST write path in
 * server/services/annotations/writes.ts. Do not unify the two shapes here.
 */

type AnnotationRow = annotationRepo.AnnotationRow;

/**
 * Encodes a `(date, id)` pagination cursor as an opaque string. `date` is
 * always a plain `YYYY-MM-DD` value (see `performanceAnnotations.date`),
 * which never contains `:`, so a single `date:id` split is unambiguous.
 */
function encodeAnnotationCursor(row: { date: string; id: number }): string {
  return `${row.date}:${row.id}`;
}

function decodeAnnotationCursor(
  cursor: string,
): { date: string; id: number } | null {
  const separatorIndex = cursor.lastIndexOf(":");
  if (separatorIndex === -1) return null;

  const date = cursor.slice(0, separatorIndex);
  const id = Number(cursor.slice(separatorIndex + 1));
  if (!date || !Number.isFinite(id)) return null;

  return { date, id };
}

export type McpAnnotationDto = {
  cuid: string;
  date: string;
  note: string;
  kind: string;
  status: string | null;
  priority: string | null;
  evidence: unknown;
  keywords: string[];
  pages: string[];
  createdAt: string;
  updatedAt: string;
};

async function annotationTargets(annotationIds: number[]) {
  if (annotationIds.length === 0) {
    return {
      keywordsById: new Map<number, string[]>(),
      pagesById: new Map<number, string[]>(),
    };
  }

  const [keywordRows, pageRows] = await Promise.all([
    annotationRepo.listKeywordLinksByAnnotationIds(annotationIds),
    annotationRepo.listPageLinksByAnnotationIds(annotationIds),
  ]);

  const keywordsById = new Map<number, string[]>();
  for (const row of keywordRows) {
    const keywords = keywordsById.get(row.annotationId) ?? [];
    keywords.push(row.keyword);
    keywordsById.set(row.annotationId, keywords);
  }

  const pagesById = new Map<number, string[]>();
  for (const row of pageRows) {
    const pages = pagesById.get(row.annotationId) ?? [];
    pages.push(row.page);
    pagesById.set(row.annotationId, pages);
  }

  return { keywordsById, pagesById };
}

async function serializeAnnotations(
  rows: AnnotationRow[],
): Promise<McpAnnotationDto[]> {
  const { keywordsById, pagesById } = await annotationTargets(
    rows.map((row) => row.id),
  );

  return rows.map((annotation) => ({
    cuid: annotation.cuid,
    date: annotation.date,
    note: annotation.note,
    kind: annotation.kind,
    status: annotation.status,
    priority: annotation.priority,
    evidence: annotation.evidence,
    keywords: keywordsById.get(annotation.id) ?? [],
    pages: pagesById.get(annotation.id) ?? [],
    createdAt: annotation.createdAt.toISOString(),
    updatedAt: annotation.updatedAt.toISOString(),
  }));
}

/** `rankheld_get_annotation_timeline`. */
export async function listAnnotationTimelineForUser(input: {
  userId: string;
  projectCuid: string;
  limit: number;
  cursor?: string;
  kind?: string;
}): Promise<{ annotations: McpAnnotationDto[]; nextCursor: string | null }> {
  const project = await requireProjectAccess(
    input.userId,
    input.projectCuid,
    "project.read",
  );

  const cursor = input.cursor ? decodeAnnotationCursor(input.cursor) : null;
  const rows = await annotationRepo.listByProjectAndUserPaged(
    project.id,
    input.userId,
    {
      kind: input.kind ?? null,
      cursor,
      limit: input.limit + 1,
    },
  );
  const items = rows.slice(0, input.limit);
  const annotations = await serializeAnnotations(items);

  // FIXED (post-merge review): nextCursor must describe the LAST row
  // actually returned on this page, not the first excluded row — the latter
  // caused the next page to re-return an already-shown row (the same shape
  // fixed in 586c50d for the projects list and d7c1a62 for sync events).
  const lastItem = items.at(-1);
  return {
    annotations,
    nextCursor:
      rows.length > input.limit && lastItem
        ? encodeAnnotationCursor({ date: lastItem.date, id: lastItem.id })
        : null,
  };
}

/** `rankheld_get_measure_board`. */
export async function listMeasureBoardForUser(input: {
  userId: string;
  projectCuid: string;
  limit: number;
}): Promise<{ measures: McpAnnotationDto[] }> {
  const project = await requireProjectAccess(
    input.userId,
    input.projectCuid,
    "project.read",
  );

  const rows = await annotationRepo.listMeasuresByProjectAndUser(
    project.id,
    input.userId,
    input.limit,
  );
  const measures = await serializeAnnotations(rows);

  return { measures };
}

/** Idempotency-key lookup backing `rankheld_create_annotation`'s retry gate. */
export async function findAnnotationByIdempotencyKey(input: {
  userId: string;
  projectCuid: string;
  idempotencyKey: string;
}): Promise<McpAnnotationDto | null> {
  const project = await findProjectAccessOrNull(
    input.userId,
    input.projectCuid,
    "project.read",
  );
  if (!project) return null;

  const row = await annotationRepo.findByIdempotencyKey(
    project.id,
    input.userId,
    input.idempotencyKey,
  );
  if (!row) return null;

  const serialized = await serializeAnnotations([row]);
  return serialized[0] ?? null;
}

/**
 * `rankheld_create_annotation`. Deliberately non-transactional: the
 * annotation row and its two link-table inserts are three separate
 * statements, each throwing on conflict rather than ignoring it — the MCP
 * write shape, distinct from the REST path's
 * `annotationRepo.createWithLinks`.
 */
export async function createAnnotationForUser(input: {
  userId: string;
  clientId: string;
  projectCuid: string;
  date: string;
  note: string;
  kind: string;
  status?: string;
  priority?: string;
  evidence?: unknown;
  keywords: string[];
  pages: string[];
  idempotencyKey?: string;
}): Promise<McpAnnotationDto> {
  const project = await requireProjectAccess(
    input.userId,
    input.projectCuid,
    "project.write",
  );

  const annotation = await annotationRepo.insert({
    projectId: project.id,
    userId: input.userId,
    date: input.date,
    note: input.note,
    kind: input.kind,
    status: input.status,
    priority: input.priority,
    evidence: input.evidence,
    createdByClientId: input.clientId,
    idempotencyKey: input.idempotencyKey,
  });

  await annotationRepo.insertKeywordLinks(annotation.id, input.keywords);
  await annotationRepo.insertPageLinks(annotation.id, input.pages);

  const serialized = await serializeAnnotations([annotation]);
  return serialized[0]!;
}

/**
 * `rankheld_update_annotation`. Same non-transactional shape as
 * `createAnnotationForUser` — link tables are wholesale-replaced (delete
 * then throwing insert) only when the caller supplied that field.
 */
export async function updateAnnotationForUser(input: {
  userId: string;
  clientId: string;
  annotationCuid: string;
  projectCuid: string;
  date?: string;
  note?: string;
  kind?: string;
  status?: string;
  priority?: string;
  evidence?: unknown;
  keywords?: string[];
  pages?: string[];
  now?: Date;
}): Promise<McpAnnotationDto | null> {
  const project = await requireProjectAccess(
    input.userId,
    input.projectCuid,
    "project.write",
  );

  // `updatedAt` is stamped by updateByCuidAndUser itself — building `now()`
  // here would mean importing drizzle-orm into the service layer.
  const patch: Partial<annotationRepo.NewAnnotationRow> = {};
  if (input.date !== undefined) patch.date = input.date;
  else if (input.status === "done") {
    /* A measure that becomes done is dated by the day it was done, which the
       caller did not name: today. */
    const existing = await annotationRepo.findByCuidProjectUser(
      project.id,
      input.userId,
      input.annotationCuid,
    );
    if (
      existing &&
      (input.kind ?? existing.kind) === "measure" &&
      existing.status !== "done"
    ) {
      patch.date = isoDay(input.now ?? new Date());
    }
  }
  if (input.note !== undefined) patch.note = input.note;
  if (input.kind !== undefined) patch.kind = input.kind;
  if (input.status !== undefined) patch.status = input.status;
  if (input.priority !== undefined) patch.priority = input.priority;
  if (input.evidence !== undefined) patch.evidence = input.evidence;
  patch.createdByClientId = input.clientId;

  const annotation = await annotationRepo.updateByCuidAndUser({
    cuid: input.annotationCuid,
    userId: input.userId,
    projectId: project.id,
    patch,
  });
  if (!annotation) return null;

  if (input.keywords !== undefined) {
    await annotationRepo.deleteKeywordLinks(annotation.id);
    await annotationRepo.insertKeywordLinks(annotation.id, input.keywords);
  }

  if (input.pages !== undefined) {
    await annotationRepo.deletePageLinks(annotation.id);
    await annotationRepo.insertPageLinks(annotation.id, input.pages);
  }

  const serialized = await serializeAnnotations([annotation]);
  return serialized[0]!;
}
