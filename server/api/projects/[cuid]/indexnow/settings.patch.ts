import {
  createError,
  defineEventHandler,
  getRouterParams,
  readValidatedBody,
} from "h3";
import { z } from "zod";

import { requireProjectAccess } from "#server/services/projects/access";
import { updateSettings } from "#server/services/indexnow/key";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

// The range of the cap is the service's to check, so its message names it.
const bodySchema = z
  .object({
    autoSubmit: z.boolean().optional(),
    autoDailyCap: z.number().optional(),
  })
  .strict();

/** Switches automatic submit on or off and sets its daily limit. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    // Ownership before the body, so a project that is not the caller's is a
    // 404 whatever the body says.
    await requireProjectAccess(
      session.user.id,
      cuid as string,
      "project.write",
    );

    const body = await readValidatedBody(event, bodySchema.safeParse);
    if (!body.success) {
      throw createError({
        statusCode: 400,
        statusMessage: "Invalid body",
        data: body.error.flatten(),
      });
    }

    return await updateSettings(session.user.id, cuid as string, body.data);
  } catch (error) {
    handleServiceError(error);
  }
});
