import { defineEventHandler, getRouterParams, readBody } from "h3";
import { db } from "~~/server/db";
import {
  projects,
  projectGscProperties,
  gscConnections,
} from "~~/server/db/schema.postgres";
import { eq, and } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { auth } from "~~/server/utils/auth";
import {
  enqueueGscBackfill,
  GSC_BACKFILL_LEVELS,
} from "~~/server/utils/gsc-sync";
import { assertProjectHasNoGscAccount } from "#server/utils/project-gsc-sync";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({
    headers: event.headers,
  });
  if (!session) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event) as { cuid: string };
  const body = await readBody(event);

  const {
    gscConnectionId,
    propertyUrl,
    propertyType,
    backfillMonths,
    reconnect,
  } =
    body as {
      gscConnectionId: number;
      propertyUrl: string;
      propertyType: string;
      backfillMonths: number;
      reconnect?: boolean;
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
  await assertProjectHasNoGscAccount(project.id, {
    allowExisting: reconnect === true,
  });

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

  const existingRows = await db
    .select()
    .from(projectGscProperties)
    .where(
      reconnect === true
        ? eq(projectGscProperties.projectId, project.id)
        : and(
            eq(projectGscProperties.projectId, project.id),
            eq(projectGscProperties.propertyUrl, propertyUrl),
          ),
    )
    .limit(1);

  const insertResult = existingRows[0]
    ? await db
        .update(projectGscProperties)
        .set({
          gscConnectionId: connection.id,
          propertyUrl,
          propertyType,
          backfillMonths: backfillMonths || existingRows[0].backfillMonths || 3,
          lastSyncStatus: "queued",
        })
        .where(eq(projectGscProperties.id, existingRows[0].id))
        .returning()
    : await db
        .insert(projectGscProperties)
        .values({
          cuid: createId(),
          projectId: project.id,
          gscConnectionId: connection.id,
          propertyUrl,
          propertyType,
          backfillMonths: backfillMonths || 3,
          lastSyncStatus: "queued",
        })
        .returning();

  const gscProperty = insertResult[0];
  if (!gscProperty) {
    throw createError({
      statusCode: 500,
      message: "Failed to create GSC property",
    });
  }

  await enqueueGscBackfill({
    projectGscPropertyId: gscProperty.id,
    projectId: project.id,
  });

  return {
    gscPropertyId: gscProperty.id,
    gscPropertyCuid: gscProperty.cuid,
    message: `Backfill queued for ${GSC_BACKFILL_LEVELS.length} levels`,
  };
});
