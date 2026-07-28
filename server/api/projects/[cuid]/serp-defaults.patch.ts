import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { updateSerpDefaults } from "#server/services/projects/serp-defaults";
import { auth } from "#server/utils/auth";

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

  try {
    const project = await requireOwnedProject(session.user.id, cuid as string);

    const body = (await readBody(event)) as SerpDefaultsPatchBody | null;

    return await updateSerpDefaults(project.id, {
      locationCode: body?.locationCode,
      languageCode: body?.languageCode,
    });
  } catch (error) {
    if (error instanceof ServiceError) {
      throw createError(
        error.statusCode < 500
          ? { statusCode: error.statusCode, statusMessage: error.message }
          : { statusCode: error.statusCode },
      );
    }
    throw error;
  }
});
