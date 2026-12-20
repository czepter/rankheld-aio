import {
  createError,
  defineEventHandler,
  getRouterParams,
  readValidatedBody,
} from "h3";

import { requireProjectAccess } from "#server/services/projects/access";
import { saveStartPageChecklist } from "#server/services/website-check/checklist";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";
import { startPageChecklistBodySchema } from "#server/utils/start-page-checklist-body";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    await requireProjectAccess(
      session.user.id,
      cuid as string,
      "project.write",
    );

    const body = await readValidatedBody(
      event,
      startPageChecklistBodySchema.safeParse,
    );
    if (!body.success) {
      throw createError({
        statusCode: 400,
        statusMessage: "Invalid body",
        data: body.error.flatten(),
      });
    }

    return await saveStartPageChecklist(
      session.user.id,
      cuid as string,
      body.data.checked,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
