import { and, eq } from "drizzle-orm";

import { db } from "~~/server/db";
import { projects } from "~~/server/db/schema.postgres";
import { auth } from "~~/server/utils/auth";

type SerpDefaultsPatchBody = {
  locationCode?: number | null;
  languageCode?: string | null;
};

export default defineEventHandler(async (event): Promise<{
  defaultSerpLocationCode: number | null;
  defaultSerpLanguageCode: string | null;
}> => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(eq(projects.cuid, cuid as string), eq(projects.userId, session.user.id)),
    )
    .limit(1);
  if (!project) throw createError({ statusCode: 404 });

  const body = (await readBody(event)) as SerpDefaultsPatchBody | null;
  const locationCode =
    typeof body?.locationCode === "number" ? body.locationCode : null;
  const languageCode =
    typeof body?.languageCode === "string" && body.languageCode.length > 0
      ? body.languageCode
      : null;

  const [updated] = await db
    .update(projects)
    .set({
      defaultSerpLocationCode: locationCode,
      defaultSerpLanguageCode: languageCode,
    })
    .where(eq(projects.id, project.id))
    .returning({
      defaultSerpLocationCode: projects.defaultSerpLocationCode,
      defaultSerpLanguageCode: projects.defaultSerpLanguageCode,
    });

  return updated!;
});
