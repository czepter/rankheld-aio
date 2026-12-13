import {
  createError,
  defineEventHandler,
  getRouterParams,
  readValidatedBody,
} from "h3";

import { requireOwnedProject } from "#server/services/projects/ownership";
import { saveStartPageChecklist } from "#server/services/website-check/checklist";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";
import { startPageChecklistBodySchema } from "#server/utils/start-page-checklist-body";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    await requireOwnedProject(session.user.id, cuid as string);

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
