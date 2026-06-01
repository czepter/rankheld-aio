import { defineEventHandler, getRouterParams, readBody } from "h3";
import { db } from "~~/server/db";
import {
  projects,
  projectGscProperties,
  gscConnections,
} from "~~/server/db/schema.postgres";
import { queues } from "~~/server/workers/queues";
import { eq, and } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { auth } from "~~/server/utils/auth";
import type { GscLevel } from "~~/shared/types/gsc";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({
    headers: event.headers,
  });
  if (!session) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event) as { cuid: string };
  const body = await readBody(event);

  const { gscConnectionId, propertyUrl, propertyType, backfillMonths } =
    body as {
      gscConnectionId: number;
      propertyUrl: string;
      propertyType: string;
      backfillMonths: number;
    };

  // Verify user owns the project
  const projectRows = await db
    .select()
    .from(projects)
    .where(and(eq(projects.cuid, cuid), eq(projects.userId, session.user!.id)))
    .limit(1);

  const project = projectRows[0];
  if (!project)
    throw createError({ statusCode: 404, message: "Project not found" });

  // Verify GSC connection belongs to this user
  const connectionRows = await db
    .select()
    .from(gscConnections)
    .where(
      and(
        eq(gscConnections.id, gscConnectionId),
        eq(gscConnections.userId, session.user!.id),
      ),
    )
    .limit(1);

  const connection = connectionRows[0];
  if (!connection)
    throw createError({ statusCode: 404, message: "GSC connection not found" });

  // Create project_gsc_properties record
  const insertResult = await db
    .insert(projectGscProperties)
    .values({
      cuid: createId(),
      projectId: project.id,
      gscConnectionId: connection.id,
      propertyUrl,
      propertyType,
      backfillMonths: backfillMonths || 3,
    })
    .returning();

  const gscProperty = insertResult[0];
  if (!gscProperty) {
    throw createError({
      statusCode: 500,
      message: "Failed to create GSC property",
    });
  }

  // Enqueue all 7 GSC backfill levels for full coverage.
  const levels: GscLevel[] = [
    "daily",
    "daily_query",
    "daily_page",
    "daily_query_page",
    "daily_country",
    "daily_query_country",
    "daily_page_country",
  ];

  for (const level of levels) {
    await queues.gscBackfill.add(
      `${gscProperty.id}-${level}`,
      {
        projectGscPropertyId: gscProperty.id,
        projectId: project.id,
        level,
      },
      {
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
        priority: 10,
      },
    );
  }

  return {
    gscPropertyId: gscProperty.id,
    gscPropertyCuid: gscProperty.cuid,
    message: `Backfill queued for ${levels.length} levels`,
  };
});
