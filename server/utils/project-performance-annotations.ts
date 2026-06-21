import { and, count, desc, eq, gte, inArray, lte } from "drizzle-orm";

import { db } from "#server/db";
import {
  performanceAnnotationKeywords,
  performanceAnnotationPages,
  performanceAnnotations,
  gscDailyPage,
  gscDailyQuery,
  projectGscProperties,
  projects,
} from "#server/db/schema.postgres";

const annotationDb = db as any;

export const ANNOTATION_TIMELINE_LIMIT = 100;

export type AnnotationStatus = "rankt" | "teilweise" | "kein Ranking";

export type AnnotationRow = {
  id: number;
  cuid: string;
  date: string;
  note: string;
  createdAt: Date | string;
};

export type AnnotationResponse = {
  id: string;
  date: string;
  note: string;
  keywords: string[];
  pages: string[];
  createdAt: string;
};

export type AnnotationEvaluationWindow = {
  beforeStartDate: string;
  beforeEndDate: string;
  afterStartDate: string;
  afterEndDate: string;
  isPartial: boolean;
};

export type AnnotationTargetMetric = {
  afterClicks: number;
  afterPosition: number | null;
  beforeClicks: number;
  beforePosition: number | null;
  currentPosition: number | null;
  target: string;
};

export type AnnotationTimelineDailyRow = {
  clicks: number;
  date: string;
  impressions: number;
  position: number | null;
  target: string;
};

export type AnnotationTimelineTarget = {
  clicksDeltaPercent: number | null;
  position: number | null;
  positionDelta: number | null;
  status: AnnotationStatus;
  value: string;
};

export type AnnotationTimelineItem = AnnotationResponse & {
  isExpanded?: boolean;
  keywordDetails: AnnotationTimelineTarget[];
  pageDetails: AnnotationTimelineTarget[];
  summary: {
    averagePosition: number | null;
    isPartial: boolean;
    positionDelta: number | null;
    status: AnnotationStatus;
  };
  targetSummary: {
    keywordCount: number;
    label: string;
    pageCount: number;
  };
};

type LoadAnnotationsOptions = {
  endDate?: string | null;
  keyword?: string | null;
  page?: string | null;
  projectId: number;
  startDate?: string | null;
};

type LoadTimelineOptions = {
  limit?: number | null;
  projectId: number;
  today?: string;
};

type UpdateAnnotationOptions = {
  annotationCuid: string;
  date: string;
  keywords: string[];
  note: string;
  pages: string[];
  projectCuid: string;
  userId: string;
};

type CreateAnnotationOptions = {
  date: string;
  keywords: string[];
  note: string;
  pages: string[];
  projectCuid: string;
  userId: string;
};

function isoDate(value: Date | string) {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

function dateFromIso(value: string) {
  return new Date(`${value}T00:00:00.000Z`);
}

function isoDay(value: Date) {
  return value.toISOString().slice(0, 10);
}

function shiftIsoDate(value: string, days: number) {
  const date = dateFromIso(value);
  date.setUTCDate(date.getUTCDate() + days);
  return isoDay(date);
}

function minIsoDate(left: string, right: string) {
  return left <= right ? left : right;
}

function maxIsoDate(left: string, right: string) {
  return left >= right ? left : right;
}

export function resolveAnnotationTimelineLimit(value?: number | null) {
  if (value === null || value === undefined) return ANNOTATION_TIMELINE_LIMIT;
  if (!Number.isFinite(value)) return ANNOTATION_TIMELINE_LIMIT;
  return Math.min(ANNOTATION_TIMELINE_LIMIT, Math.max(1, Math.trunc(value)));
}

export function normalizeAnnotationLinks(value: string[]) {
  return Array.from(
    new Set(
      value
        .flatMap((item) => item.split(/[\n,]+/))
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
        .slice(0, 50),
    ),
  );
}

export function calculatePositionDelta(
  beforePosition: number | null,
  afterPosition: number | null,
) {
  if (beforePosition === null || afterPosition === null) return null;

  const delta = beforePosition - afterPosition;
  const sign = delta < 0 ? -1 : 1;
  return (sign * Math.round(Math.abs(delta) * 10)) / 10;
}

export function summarizeAnnotationStatus(
  totalTargets: number,
  rankingTargets: number,
): AnnotationStatus {
  if (totalTargets <= 0 || rankingTargets <= 0) return "kein Ranking";
  if (rankingTargets >= totalTargets) return "rankt";
  return "teilweise";
}

export function buildAnnotationEvaluationWindow(
  annotationDate: string,
  today = isoDay(new Date()),
): AnnotationEvaluationWindow {
  const afterWindowEnd = shiftIsoDate(annotationDate, 14);
  const afterEndDate = minIsoDate(afterWindowEnd, today);

  return {
    beforeStartDate: shiftIsoDate(annotationDate, -14),
    beforeEndDate: shiftIsoDate(annotationDate, -1),
    afterStartDate: shiftIsoDate(annotationDate, 1),
    afterEndDate,
    isPartial: afterEndDate < afterWindowEnd,
  };
}

export function buildAnnotationResponse(
  row: AnnotationRow,
  keywords: string[],
  pages: string[],
): AnnotationResponse {
  return {
    id: row.cuid,
    date: row.date,
    note: row.note,
    keywords,
    pages,
    createdAt: isoDate(row.createdAt),
  };
}

function average(values: Array<number | null>) {
  const numericValues = values.filter(
    (value): value is number => typeof value === "number",
  );
  if (numericValues.length === 0) return null;

  return (
    Math.round(
      (numericValues.reduce((total, value) => total + value, 0) /
        numericValues.length) *
        10,
    ) / 10
  );
}

function calculateClicksDeltaPercent(
  beforeClicks: number,
  afterClicks: number,
) {
  if (beforeClicks <= 0) return afterClicks > 0 ? 100 : null;
  return Math.round(((afterClicks - beforeClicks) / beforeClicks) * 100);
}

function buildTargetSummaryLabel(pageCount: number, keywordCount: number) {
  const parts: string[] = [];
  if (pageCount > 0)
    parts.push(`${pageCount} ${pageCount === 1 ? "Page" : "Pages"}`);
  if (keywordCount > 0) {
    parts.push(
      `${keywordCount} ${keywordCount === 1 ? "Keyword" : "Keywords"}`,
    );
  }
  return parts.join(" · ") || "Keine Links";
}

function buildTimelineTarget(metric: AnnotationTargetMetric) {
  const hasRanking =
    metric.afterPosition !== null || metric.currentPosition !== null;
  const position = metric.afterPosition ?? metric.currentPosition;

  return {
    value: metric.target,
    status: hasRanking ? "rankt" : "kein Ranking",
    position,
    positionDelta: calculatePositionDelta(
      metric.beforePosition,
      metric.afterPosition,
    ),
    clicksDeltaPercent: calculateClicksDeltaPercent(
      metric.beforeClicks,
      metric.afterClicks,
    ),
  } satisfies AnnotationTimelineTarget;
}

export function buildAnnotationTimelineItem({
  annotation,
  isPartial,
  keywordMetrics,
  pageMetrics,
}: {
  annotation: AnnotationResponse;
  isPartial: boolean;
  keywordMetrics: AnnotationTargetMetric[];
  pageMetrics: AnnotationTargetMetric[];
}): AnnotationTimelineItem {
  const keywordDetails = keywordMetrics.map(buildTimelineTarget);
  const pageDetails = pageMetrics.map(buildTimelineTarget);
  const targets = [...keywordDetails, ...pageDetails];
  const rankingTargets = targets.filter((target) => target.position !== null);

  return {
    ...annotation,
    targetSummary: {
      keywordCount: annotation.keywords.length,
      pageCount: annotation.pages.length,
      label: buildTargetSummaryLabel(
        annotation.pages.length,
        annotation.keywords.length,
      ),
    },
    summary: {
      status: summarizeAnnotationStatus(targets.length, rankingTargets.length),
      averagePosition: average(targets.map((target) => target.position)),
      positionDelta: average(targets.map((target) => target.positionDelta)),
      isPartial,
    },
    keywordDetails,
    pageDetails,
  };
}

export function buildAnnotationTimelineSummary({
  items,
  limit,
  total,
}: {
  items: AnnotationTimelineItem[];
  limit: number;
  total: number;
}) {
  return {
    total,
    returned: items.length,
    limit,
    hasMore: total > items.length,
    positive: items.filter((item) => (item.summary.positionDelta ?? 0) > 0)
      .length,
    withoutRanking: items.filter(
      (item) => item.summary.status === "kein Ranking",
    ).length,
  };
}

export async function loadProjectForUser(projectCuid: string, userId: string) {
  const projectRows = await annotationDb
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.cuid, projectCuid), eq(projects.userId, userId)))
    .limit(1);

  const project = projectRows[0] as { id: number } | undefined;
  if (!project) {
    throw createError({ statusCode: 404 });
  }

  return project;
}

async function loadLinkedAnnotationIds({
  keyword,
  page,
}: {
  keyword?: string | null;
  page?: string | null;
}) {
  const linkedSets: Array<Set<number>> = [];

  if (keyword) {
    const rows = await annotationDb
      .select({ annotationId: performanceAnnotationKeywords.annotationId })
      .from(performanceAnnotationKeywords)
      .where(eq(performanceAnnotationKeywords.keyword, keyword));
    linkedSets.push(
      new Set(rows.map((row: { annotationId: number }) => row.annotationId)),
    );
  }

  if (page) {
    const rows = await annotationDb
      .select({ annotationId: performanceAnnotationPages.annotationId })
      .from(performanceAnnotationPages)
      .where(eq(performanceAnnotationPages.page, page));
    linkedSets.push(
      new Set(rows.map((row: { annotationId: number }) => row.annotationId)),
    );
  }

  if (linkedSets.length === 0) return null;

  return [...linkedSets[0]!].filter((id) =>
    linkedSets.every((linkedSet) => linkedSet.has(id)),
  );
}

export async function loadProjectAnnotations(options: LoadAnnotationsOptions) {
  const linkedIds = await loadLinkedAnnotationIds({
    keyword: options.keyword?.trim() || null,
    page: options.page?.trim() || null,
  });

  if (linkedIds?.length === 0) return [];

  const conditions = [eq(performanceAnnotations.projectId, options.projectId)];
  if (options.startDate) {
    conditions.push(gte(performanceAnnotations.date, options.startDate));
  }
  if (options.endDate) {
    conditions.push(lte(performanceAnnotations.date, options.endDate));
  }
  if (linkedIds) {
    conditions.push(inArray(performanceAnnotations.id, linkedIds));
  }

  const annotationRows = (await annotationDb
    .select({
      id: performanceAnnotations.id,
      cuid: performanceAnnotations.cuid,
      date: performanceAnnotations.date,
      note: performanceAnnotations.note,
      createdAt: performanceAnnotations.createdAt,
    })
    .from(performanceAnnotations)
    .where(and(...conditions))) as AnnotationRow[];

  return buildAnnotationResponses(annotationRows);
}

async function loadProjectPropertyIds(projectId: number) {
  const propertyRows = (await annotationDb
    .select({ id: projectGscProperties.id })
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, projectId))) as Array<{
    id: number;
  }>;

  return propertyRows.map((row) => row.id);
}

function aggregateDailyRows(
  rows: AnnotationTimelineDailyRow[],
  target: string,
  startDate: string,
  endDate: string,
) {
  let clicks = 0;
  let weightedPosition = 0;
  let weightTotal = 0;

  for (const row of rows) {
    if (row.target !== target || row.date < startDate || row.date > endDate) {
      continue;
    }

    clicks += row.clicks;

    if (row.position !== null) {
      const weight = Math.max(row.impressions, 1);
      weightedPosition += row.position * weight;
      weightTotal += weight;
    }
  }

  return {
    clicks,
    position: weightTotal > 0 ? weightedPosition / weightTotal : null,
  };
}

function groupDailyRowsByTarget(rows: AnnotationTimelineDailyRow[]) {
  const rowsByTarget = new Map<string, AnnotationTimelineDailyRow[]>();
  for (const row of rows) {
    const targetRows = rowsByTarget.get(row.target) ?? [];
    targetRows.push(row);
    rowsByTarget.set(row.target, targetRows);
  }
  return rowsByTarget;
}

export function buildAnnotationTimelineItemsFromDailyRows({
  annotations,
  keywordRows,
  pageRows,
  today,
}: {
  annotations: AnnotationResponse[];
  keywordRows: AnnotationTimelineDailyRow[];
  pageRows: AnnotationTimelineDailyRow[];
  today?: string;
}) {
  const keywordRowsByTarget = groupDailyRowsByTarget(keywordRows);
  const pageRowsByTarget = groupDailyRowsByTarget(pageRows);

  return annotations.map((annotation) => {
    const window = buildAnnotationEvaluationWindow(annotation.date, today);
    const keywordMetrics = annotation.keywords.map((keyword) => {
      const rows = keywordRowsByTarget.get(keyword) ?? [];
      const before = aggregateDailyRows(
        rows,
        keyword,
        window.beforeStartDate,
        window.beforeEndDate,
      );
      const after = aggregateDailyRows(
        rows,
        keyword,
        window.afterStartDate,
        window.afterEndDate,
      );

      return {
        target: keyword,
        beforePosition: before.position,
        afterPosition: after.position,
        currentPosition: after.position,
        beforeClicks: before.clicks,
        afterClicks: after.clicks,
      };
    });
    const pageMetrics = annotation.pages.map((page) => {
      const rows = pageRowsByTarget.get(page) ?? [];
      const before = aggregateDailyRows(
        rows,
        page,
        window.beforeStartDate,
        window.beforeEndDate,
      );
      const after = aggregateDailyRows(
        rows,
        page,
        window.afterStartDate,
        window.afterEndDate,
      );

      return {
        target: page,
        beforePosition: before.position,
        afterPosition: after.position,
        currentPosition: after.position,
        beforeClicks: before.clicks,
        afterClicks: after.clicks,
      };
    });

    return buildAnnotationTimelineItem({
      annotation,
      keywordMetrics,
      pageMetrics,
      isPartial: window.isPartial,
    });
  });
}

function resolveTimelineDailyRange(
  annotations: AnnotationResponse[],
  today?: string,
) {
  let startDate: string | null = null;
  let endDate: string | null = null;

  for (const annotation of annotations) {
    const window = buildAnnotationEvaluationWindow(annotation.date, today);
    startDate =
      startDate === null
        ? window.beforeStartDate
        : minIsoDate(startDate, window.beforeStartDate);
    endDate =
      endDate === null
        ? window.afterEndDate
        : maxIsoDate(endDate, window.afterEndDate);
  }

  return startDate && endDate ? { startDate, endDate } : null;
}

function uniqueTargets(values: string[][]) {
  return Array.from(new Set(values.flat())).filter(Boolean);
}

function toNullableNumber(value: unknown) {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

async function loadTimelineDailyRows({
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

  const table = targetType === "keyword" ? gscDailyQuery : gscDailyPage;
  const targetColumn =
    targetType === "keyword" ? gscDailyQuery.query : gscDailyPage.pageUrl;

  const rows = (await annotationDb
    .select({
      target: targetColumn,
      date: table.date,
      clicks: table.clicks,
      impressions: table.impressions,
      position: table.position,
    })
    .from(table)
    .where(
      and(
        inArray(table.projectGscPropertyId, propertyIds),
        inArray(targetColumn, targets),
        gte(table.date, startDate),
        lte(table.date, endDate),
      ),
    )) as Array<{
    clicks: unknown;
    date: string;
    impressions: unknown;
    position: unknown;
    target: string;
  }>;

  return rows.map((row) => ({
    target: row.target,
    date: row.date,
    clicks: Number(row.clicks ?? 0),
    impressions: Number(row.impressions ?? 0),
    position: toNullableNumber(row.position),
  }));
}

export async function loadProjectAnnotationTimeline({
  limit,
  projectId,
  today,
}: LoadTimelineOptions) {
  const resolvedLimit = resolveAnnotationTimelineLimit(limit);
  const annotationRows = (await annotationDb
    .select({
      id: performanceAnnotations.id,
      cuid: performanceAnnotations.cuid,
      date: performanceAnnotations.date,
      note: performanceAnnotations.note,
      createdAt: performanceAnnotations.createdAt,
    })
    .from(performanceAnnotations)
    .where(eq(performanceAnnotations.projectId, projectId))
    .orderBy(desc(performanceAnnotations.date))
    .limit(resolvedLimit)) as AnnotationRow[];
  const [countRow] = (await annotationDb
    .select({ total: count() })
    .from(performanceAnnotations)
    .where(eq(performanceAnnotations.projectId, projectId))) as Array<{
    total: number;
  }>;
  const annotations = await buildAnnotationResponses(annotationRows);
  const propertyIds = await loadProjectPropertyIds(projectId);
  const dailyRange = resolveTimelineDailyRange(annotations, today);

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

  const items = buildAnnotationTimelineItemsFromDailyRows({
    annotations,
    keywordRows,
    pageRows,
    today,
  });

  return {
    summary: buildAnnotationTimelineSummary({
      items,
      limit: resolvedLimit,
      total: Number(countRow?.total ?? items.length),
    }),
    annotations: items,
  };
}

export async function buildAnnotationResponses(
  annotationRows: AnnotationRow[],
) {
  const annotationIds = annotationRows.map((row) => row.id);
  const [keywordRows, pageRows] =
    annotationIds.length === 0
      ? [[], []]
      : await Promise.all([
          annotationDb
            .select({
              annotationId: performanceAnnotationKeywords.annotationId,
              keyword: performanceAnnotationKeywords.keyword,
            })
            .from(performanceAnnotationKeywords)
            .where(
              inArray(
                performanceAnnotationKeywords.annotationId,
                annotationIds,
              ),
            ),
          annotationDb
            .select({
              annotationId: performanceAnnotationPages.annotationId,
              page: performanceAnnotationPages.page,
            })
            .from(performanceAnnotationPages)
            .where(
              inArray(performanceAnnotationPages.annotationId, annotationIds),
            ),
        ]);

  const keywordsByAnnotation = new Map<number, string[]>();
  for (const row of keywordRows as Array<{
    annotationId: number;
    keyword: string;
  }>) {
    keywordsByAnnotation.set(row.annotationId, [
      ...(keywordsByAnnotation.get(row.annotationId) ?? []),
      row.keyword,
    ]);
  }

  const pagesByAnnotation = new Map<number, string[]>();
  for (const row of pageRows as Array<{ annotationId: number; page: string }>) {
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

export async function updateProjectAnnotationForUser(
  options: UpdateAnnotationOptions,
) {
  const project = await loadProjectForUser(options.projectCuid, options.userId);
  const keywords = normalizeAnnotationLinks(options.keywords);
  const pages = normalizeAnnotationLinks(options.pages);

  return annotationDb.transaction((transactionDb: any) =>
    updateProjectAnnotationWithDb({
      dbClient: transactionDb,
      annotationCuid: options.annotationCuid,
      date: options.date,
      keywords,
      note: options.note,
      pages,
      projectId: project.id,
      userId: options.userId,
    }),
  );
}

async function updateProjectAnnotationWithDb({
  annotationCuid,
  dbClient,
  date,
  keywords,
  note,
  pages,
  projectId,
  userId,
}: {
  annotationCuid: string;
  dbClient: any;
  date: string;
  keywords: string[];
  note: string;
  pages: string[];
  projectId: number;
  userId: string;
}) {
  const annotationRows = (await dbClient
    .update(performanceAnnotations)
    .set({
      date,
      note,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(performanceAnnotations.cuid, annotationCuid),
        eq(performanceAnnotations.projectId, projectId),
        eq(performanceAnnotations.userId, userId),
      ),
    )
    .returning({
      id: performanceAnnotations.id,
      cuid: performanceAnnotations.cuid,
      date: performanceAnnotations.date,
      note: performanceAnnotations.note,
      createdAt: performanceAnnotations.createdAt,
    })) as AnnotationRow[];

  const annotation = annotationRows[0];
  if (!annotation) {
    throw createError({ statusCode: 404 });
  }

  await dbClient
    .delete(performanceAnnotationKeywords)
    .where(eq(performanceAnnotationKeywords.annotationId, annotation.id));
  await dbClient
    .delete(performanceAnnotationPages)
    .where(eq(performanceAnnotationPages.annotationId, annotation.id));

  if (keywords.length > 0) {
    await dbClient
      .insert(performanceAnnotationKeywords)
      .values(
        keywords.map((keyword) => ({
          annotationId: annotation.id,
          keyword,
        })),
      )
      .onConflictDoNothing();
  }

  if (pages.length > 0) {
    await dbClient
      .insert(performanceAnnotationPages)
      .values(
        pages.map((page) => ({
          annotationId: annotation.id,
          page,
        })),
      )
      .onConflictDoNothing();
  }

  return buildAnnotationResponse(annotation, keywords, pages);
}

export async function createProjectAnnotationForUser(
  options: CreateAnnotationOptions,
) {
  const project = await loadProjectForUser(options.projectCuid, options.userId);
  const keywords = normalizeAnnotationLinks(options.keywords);
  const pages = normalizeAnnotationLinks(options.pages);

  return annotationDb.transaction(async (transactionDb: any) => {
    const annotationRows = (await transactionDb
      .insert(performanceAnnotations)
      .values({
        projectId: project.id,
        userId: options.userId,
        date: options.date,
        note: options.note,
        updatedAt: new Date(),
      })
      .returning({
        id: performanceAnnotations.id,
        cuid: performanceAnnotations.cuid,
        date: performanceAnnotations.date,
        note: performanceAnnotations.note,
        createdAt: performanceAnnotations.createdAt,
      })) as AnnotationRow[];
    const annotation = annotationRows[0]!;

    if (keywords.length > 0) {
      await transactionDb
        .insert(performanceAnnotationKeywords)
        .values(
          keywords.map((keyword) => ({
            annotationId: annotation.id,
            keyword,
          })),
        )
        .onConflictDoNothing();
    }

    if (pages.length > 0) {
      await transactionDb
        .insert(performanceAnnotationPages)
        .values(
          pages.map((page) => ({
            annotationId: annotation.id,
            page,
          })),
        )
        .onConflictDoNothing();
    }

    return buildAnnotationResponse(annotation, keywords, pages);
  });
}
