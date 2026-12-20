import * as annotationRepo from "#server/repositories/annotation.repo";
import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import { buildClicksWindow } from "#server/services/annotations/clicks-window";
import {
  buildAnnotationResponse,
  buildAnnotationTimelineItemsFromDailyRows,
  buildAnnotationTimelineSummary,
  toNullableNumber,
  uniqueTargets,
} from "#server/services/annotations/presentation";
import type {
  AnnotationResponse,
  AnnotationRow,
  AnnotationTimelineDailyRow,
  LoadAnnotationsOptions,
  LoadTimelineOptions,
} from "#server/services/annotations/types";
import {
  isoDay,
  minIsoDate,
  resolveAnnotationTimelineLimit,
  resolveTimelineDailyRange,
  shiftIsoDate,
} from "#server/services/annotations/window";
import { requireProjectAccess } from "#server/services/projects/access";

/**
 * Read paths relocated from server/utils/project-performance-annotations.ts
 * (sub-project 3, Task 3), with Drizzle queries swapped for
 * server/repositories/annotation.repo.ts and
 * server/repositories/gsc-property.repo.ts calls. Logic is unchanged; only
 * the persistence layer moved, plus the `now` clock injection on the
 * timeline read (see window.ts).
 */

async function loadLinkedAnnotationIds({
  keyword,
  page,
}: {
  keyword?: string | null;
  page?: string | null;
}) {
  const linkedSets: Array<Set<number>> = [];

  if (keyword) {
    const rows = await annotationRepo.listAnnotationIdsByKeyword(keyword);
    linkedSets.push(new Set(rows.map((row) => row.annotationId)));
  }

  if (page) {
    const rows = await annotationRepo.listAnnotationIdsByPage(page);
    linkedSets.push(new Set(rows.map((row) => row.annotationId)));
  }

  if (linkedSets.length === 0) return null;

  return [...linkedSets[0]!].filter((id) =>
    linkedSets.every((linkedSet) => linkedSet.has(id)),
  );
}

/**
 * Resolves the keyword/page links for a batch of annotation rows into wire
 * responses. Consumed by `getProjectAnnotations` and
 * `getProjectAnnotationTimeline`.
 */
export async function buildAnnotationResponses(
  annotationRows: AnnotationRow[],
): Promise<AnnotationResponse[]> {
  const annotationIds = annotationRows.map((row) => row.id);
  const [keywordRows, pageRows] =
    annotationIds.length === 0
      ? [[], []]
      : await Promise.all([
          annotationRepo.listKeywordLinksByAnnotationIds(annotationIds),
          annotationRepo.listPageLinksByAnnotationIds(annotationIds),
        ]);

  const keywordsByAnnotation = new Map<number, string[]>();
  for (const row of keywordRows) {
    keywordsByAnnotation.set(row.annotationId, [
      ...(keywordsByAnnotation.get(row.annotationId) ?? []),
      row.keyword,
    ]);
  }

  const pagesByAnnotation = new Map<number, string[]>();
  for (const row of pageRows) {
    pagesByAnnotation.set(row.annotationId, [
      ...(pagesByAnnotation.get(row.annotationId) ?? []),
      row.page,
    ]);
  }

  return annotationRows.map((row) =>
    buildAnnotationResponse(
      row,
      keywordsByAnnotation.get(row.id) ?? [],
      pagesByAnnotation.get(row.id) ?? [],
    ),
  );
}

/**
 * Earliest synced `gsc_daily` date for a project, or `null` when nothing has
 * synced yet. Backs GET /api/projects/[cuid]/annotations' `dataStartDate`
 * field — an inline query on the endpoint that was not part of the Task 3
 * relocation; see server/repositories/gsc-daily.repo.ts's `coverageStartDate`.
 */
export async function getProjectAnnotationsDataStartDate(
  userId: string,
  projectCuid: string,
): Promise<string | null> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  return gscDailyRepo.coverageStartDate(project.id);
}

/** GET /api/projects/[cuid]/annotations — list, optionally filtered. */
export async function getProjectAnnotations(
  userId: string,
  projectCuid: string,
  options: LoadAnnotationsOptions = {},
): Promise<AnnotationResponse[]> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );

  const linkedIds = await loadLinkedAnnotationIds({
    keyword: options.keyword?.trim() || null,
    page: options.page?.trim() || null,
  });

  if (linkedIds?.length === 0) return [];

  const annotationRows = await annotationRepo.listByProject(project.id, {
    startDate: options.startDate ?? null,
    endDate: options.endDate ?? null,
    annotationIds: linkedIds,
  });

  return buildAnnotationResponses(annotationRows);
}

export async function loadProjectPropertyIds(projectId: number) {
  const propertyRows = await gscPropertyRepo.findByProjectIds([projectId]);
  return propertyRows.map((row) => row.id);
}

export async function loadTimelineDailyRows({
  endDate,
  propertyIds,
  startDate,
  targets,
  targetType,
}: {
  endDate: string;
  propertyIds: number[];
  startDate: string;
  targets: string[];
  targetType: "keyword" | "page";
}): Promise<AnnotationTimelineDailyRow[]> {
  if (propertyIds.length === 0 || targets.length === 0) return [];

  const rows =
    targetType === "keyword"
      ? await annotationRepo.keywordDailyRowsForTargets(
          propertyIds,
          targets,
          startDate,
          endDate,
        )
      : await annotationRepo.pageDailyRowsForTargets(
          propertyIds,
          targets,
          startDate,
          endDate,
        );

  return rows.map((row) => ({
    target: row.target,
    date: row.date,
    clicks: Number(row.clicks ?? 0),
    impressions: Number(row.impressions ?? 0),
    position: toNullableNumber(row.position),
  }));
}

/**
 * The property's stored clicks per day, from the earliest window up to today,
 * in one query. The last 14 days are always part of it, so that the newest
 * stored day is found even when every note is younger than the data. Null
 * without a GSC property.
 */
export async function loadPropertyClicksByDay({
  propertyIds,
  startDate,
  today,
}: {
  propertyIds: number[];
  startDate: string;
  today: string;
}) {
  if (propertyIds.length === 0) return null;

  /* The chunked read: the range can span years of notes. */
  const rows = await gscDailyRepo.dailyAggregateByDateRangeChunked(
    propertyIds,
    minIsoDate(startDate, shiftIsoDate(today, -14)),
    today,
    "all",
  );

  return new Map(
    rows.map((row) => [
      row.date instanceof Date ? isoDay(row.date) : row.date,
      /* SUM arrives as a string. */
      Number(row.clicks),
    ]),
  );
}

/** GET /api/projects/[cuid]/annotations/timeline. */
export async function getProjectAnnotationTimeline(
  userId: string,
  projectCuid: string,
  options: LoadTimelineOptions = {},
  now: Date = new Date(),
) {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );

  const resolvedLimit = resolveAnnotationTimelineLimit(options.limit);
  const annotationRows = await annotationRepo.listByProjectOrderedByDateDesc(
    project.id,
    resolvedLimit,
  );
  const total = await annotationRepo.countByProject(project.id);
  const annotations = await buildAnnotationResponses(annotationRows);
  const propertyIds = await loadProjectPropertyIds(project.id);
  const dailyRange = resolveTimelineDailyRange(annotations, now);

  const [keywordRows, pageRows] = dailyRange
    ? await Promise.all([
        loadTimelineDailyRows({
          propertyIds,
          targets: uniqueTargets(
            annotations.map((annotation) => annotation.keywords),
          ),
          targetType: "keyword",
          startDate: dailyRange.startDate,
          endDate: dailyRange.endDate,
        }),
        loadTimelineDailyRows({
          propertyIds,
          targets: uniqueTargets(
            annotations.map((annotation) => annotation.pages),
          ),
          targetType: "page",
          startDate: dailyRange.startDate,
          endDate: dailyRange.endDate,
        }),
      ])
    : [[], []];

  const clicksByDay = dailyRange
    ? await loadPropertyClicksByDay({
        propertyIds,
        startDate: dailyRange.startDate,
        today: isoDay(now),
      })
    : null;

  const items = buildAnnotationTimelineItemsFromDailyRows({
    annotations,
    keywordRows,
    pageRows,
    now,
  }).map((item) => ({
    ...item,
    clicksWindow: buildClicksWindow(item.date, clicksByDay),
  }));

  return {
    summary: buildAnnotationTimelineSummary({
      items,
      limit: resolvedLimit,
      total: Number(total ?? items.length),
    }),
    annotations: items,
  };
}
