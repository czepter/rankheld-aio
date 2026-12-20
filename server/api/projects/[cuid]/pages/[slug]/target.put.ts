import {
  createError,
  defineEventHandler,
  getRouterParams,
  readValidatedBody,
} from "h3";

import { requireProjectAccess } from "#server/services/projects/access";
import { savePageTarget } from "#server/services/website-check/targets";
import { auth } from "#server/utils/auth";
import { pageTargetBodySchema } from "#server/utils/page-target-body";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, slug } = getRouterParams(event);

  try {
    await requireProjectAccess(
      session.user.id,
      cuid as string,
      "project.write",
    );

    const body = await readValidatedBody(event, pageTargetBodySchema.safeParse);
    if (!body.success) {
      throw createError({
        statusCode: 400,
        statusMessage: "Invalid body",
        data: body.error.flatten(),
      });
    }

    return await savePageTarget(
      session.user.id,
      cuid as string,
      slug as string,
      body.data,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
