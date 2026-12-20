import {
  createError,
  defineEventHandler,
  getRouterParams,
  readValidatedBody,
} from "h3";

import { previewBrandRules } from "#server/services/gsc/brand";
import { requireProjectAccess } from "#server/services/projects/access";
import { auth } from "#server/utils/auth";
import { brandRulesBodySchema } from "#server/utils/brand-rules-body";
import { handleServiceError } from "#server/utils/service-error-http";

/** What a draft rule list would match. Read-only: nothing is stored. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    await requireProjectAccess(session.user.id, cuid as string, "project.read");

    const body = await readValidatedBody(event, brandRulesBodySchema.safeParse);
    if (!body.success) {
      throw createError({
        statusCode: 400,
        statusMessage: "Invalid body",
        data: body.error.flatten(),
      });
    }

    return await previewBrandRules(
      session.user.id,
      cuid as string,
      body.data.rules,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
