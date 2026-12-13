import {
  createError,
  defineEventHandler,
  getRouterParams,
  readValidatedBody,
} from "h3";
import { z } from "zod";

import { setUrlInspectionRecheck } from "#server/services/gsc/url-inspection";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

const bodySchema = z.object({ recheck: z.boolean() }).strict();

/** Switches the nightly re-inspection of the project's pages on or off. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  const body = await readValidatedBody(event, bodySchema.safeParse);
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  try {
    return await setUrlInspectionRecheck(
      session.user.id,
      cuid as string,
      body.data.recheck,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
