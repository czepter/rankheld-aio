import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  performanceAnnotationKeywords,
  gscDaily,
  performanceAnnotationPages,
  performanceAnnotations,
  projectGscProperties,
  projects,
} from "#server/db/schema.postgres";
import { auth } from "#server/utils/auth";
import { normalizePerformanceChartAnnotations } from "~~/shared/utils/project-performance-chart";

const annotationDb = db as any;

type AnnotationRow = {
  id: number;
  cuid: string;
  date: string;
  note: string;
  createdAt: Date | string;
};

function isoDate(value: Date | string) {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

async function loadLinkedAnnotationIds({
  keyword,
  page,
}: {
  keyword?: string;
  page?: string;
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

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const projectCuid = getRouterParam(event, "cuid");
  if (!projectCuid) throw createError({ statusCode: 404 });

  const projectRows = await annotationDb
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(eq(projects.cuid, projectCuid), eq(projects.userId, session.user.id)),
    )
    .limit(1);

  const project = projectRows[0];
  if (!project) throw createError({ statusCode: 404 });

  const query = getQuery(event);
  const startDate =
    typeof query.startDate === "string" ? query.startDate : null;
  const endDate = typeof query.endDate === "string" ? query.endDate : null;
  const keyword = typeof query.keyword === "string" ? query.keyword.trim() : "";
  const page = typeof query.page === "string" ? query.page.trim() : "";
  const linkedIds = await loadLinkedAnnotationIds({
    keyword: keyword || undefined,
    page: page || undefined,
  });
  const [coverage] = await annotationDb
    .select({ dataStartDate: sql<string | null>`MIN(${gscDaily.date})` })
    .from(gscDaily)
    .innerJoin(
      projectGscProperties,
      eq(gscDaily.projectGscPropertyId, projectGscProperties.id),
    )
    .where(eq(projectGscProperties.projectId, project.id));
  const dataStartDate = coverage?.dataStartDate ?? null;

  if (linkedIds?.length === 0) return { annotations: [], dataStartDate };

  const conditions = [eq(performanceAnnotations.projectId, project.id)];
  if (startDate) conditions.push(gte(performanceAnnotations.date, startDate));
  if (endDate) conditions.push(lte(performanceAnnotations.date, endDate));
  if (linkedIds) conditions.push(inArray(performanceAnnotations.id, linkedIds));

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

  return {
    dataStartDate,
    annotations: normalizePerformanceChartAnnotations(
      annotationRows.map((row) => ({
        id: row.cuid,
        date: row.date,
        note: row.note,
        keywords: keywordsByAnnotation.get(row.id) ?? [],
        pages: pagesByAnnotation.get(row.id) ?? [],
        createdAt: isoDate(row.createdAt),
      })),
    ),
  };
});
