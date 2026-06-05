import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { pages, projects } from "#server/db/schema.postgres";
import { enqueueAdminPageStatusChecks } from "#server/utils/admin-page-status-checks";
import { requireAdmin } from "~~/server/utils/require-admin";

type PageStatusCheckCommandBody = {
  projectCuid?: string;
};

export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const body =
    ((await readBody(event).catch(() => ({}))) as PageStatusCheckCommandBody) ??
    {};
  const projectCuid =
    typeof body.projectCuid === "string" && body.projectCuid.trim().length > 0
      ? body.projectCuid.trim()
      : null;

  const pageRows = projectCuid
    ? await db
        .select()
        .from(pages)
        .innerJoin(projects, eq(pages.projectId, projects.id))
        .where(eq(projects.cuid, projectCuid))
        .execute()
    : await db.select().from(pages).execute();
  const pagesToCheck = projectCuid
    ? (
        pageRows as Array<{
          pages: { id: number; projectId: number };
        }>
      ).map((row) => ({
        id: row.pages.id,
        projectId: row.pages.projectId,
      }))
    : (pageRows as Array<{ id: number; projectId: number }>).map((row) => ({
        id: row.id,
        projectId: row.projectId,
      }));

  return {
    ...(await enqueueAdminPageStatusChecks(pagesToCheck)),
    projectCuid,
  };
});
