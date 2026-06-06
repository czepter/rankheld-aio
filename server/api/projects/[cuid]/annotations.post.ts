import { and, eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "#server/db";
import {
  performanceAnnotationKeywords,
  performanceAnnotationPages,
  performanceAnnotations,
  projects,
} from "#server/db/schema.postgres";
import { auth } from "#server/utils/auth";
import { normalizePerformanceChartAnnotations } from "~~/shared/utils/project-performance-chart";

const annotationDb = db as any;

const bodySchema = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    note: z.string().trim().min(1).max(1000),
    keywords: z.array(z.string()).default([]),
    pages: z.array(z.string()).default([]),
  })
  .strict();

function normalizeLinks(value: string[]) {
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

function isoDate(value: Date | string) {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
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

  const body = await readValidatedBody(event, bodySchema.safeParse);
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  const keywords = normalizeLinks(body.data.keywords);
  const pages = normalizeLinks(body.data.pages);
  const annotationRows = await annotationDb
    .insert(performanceAnnotations)
    .values({
      projectId: project.id,
      userId: session.user.id,
      date: body.data.date,
      note: body.data.note,
      updatedAt: new Date(),
    })
    .returning({
      id: performanceAnnotations.id,
      cuid: performanceAnnotations.cuid,
      date: performanceAnnotations.date,
      note: performanceAnnotations.note,
      createdAt: performanceAnnotations.createdAt,
    });
  const annotation = annotationRows[0]!;

  if (keywords.length > 0) {
    await annotationDb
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
    await annotationDb
      .insert(performanceAnnotationPages)
      .values(
        pages.map((page) => ({
          annotationId: annotation.id,
          page,
        })),
      )
      .onConflictDoNothing();
  }

  const normalized = normalizePerformanceChartAnnotations([
    {
      id: annotation.cuid,
      date: annotation.date,
      note: annotation.note,
      keywords,
      pages,
      createdAt: isoDate(annotation.createdAt),
    },
  ]);

  return { annotation: normalized[0] };
});
