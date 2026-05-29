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

  const { gscConnectionId, propertyUrl, propertyType, backfillMonths } = body as any;

  // Verify user owns the project
  const project = await (db as any).query.projects.findFirst({
    where: and(eq(projects.cuid, cuid), eq(projects.userId, session.user!.id)),
  });

  if (!project)
    throw createError({ statusCode: 404, message: "Project not found" });

  // Verify GSC connection belongs to this user
  const connection = await (db as any).query.gscConnections.findFirst({
    where: and(
      eq(gscConnections.id, gscConnectionId),
      eq(gscConnections.userId, session.user!.id),
    ),
  });

  if (!connection)
    throw createError({ statusCode: 404, message: "GSC connection not found" });

  // Create project_gsc_properties record
  const gscProperty = await (db as any)
    .insert(projectGscProperties)
    .values({
      cuid: createId(),
      projectId: project!.id,
      gscConnectionId: connection!.id,
      propertyUrl,
      propertyType,
      backfillMonths: backfillMonths || 3,
    })
    .returning()
    .then((rows: any) => rows[0]);

  // Enqueue 2 backfill jobs for P1 (gsc:daily and gsc:daily_query)
  const levels: GscLevel[] = ["daily", "daily_query"];

  for (const level of levels) {
    await queues.gscBackfill.add(
      `${gscProperty.id}-${level}`,
      {
        projectGscPropertyId: gscProperty.id,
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
    message: "Backfill queued for 2 levels (daily, daily_query)",
  };
});
