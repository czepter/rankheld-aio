import {
  createError,
  defineEventHandler,
  getRouterParams,
  readValidatedBody,
} from "h3";
import { z } from "zod";

import {
  inspectUrls,
  MAX_INSPECTION_TARGETS,
} from "#server/services/gsc/url-inspection";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

const bodySchema = z
  .object({
    /** Cuids of pages of the project. */
    pageIds: z.array(z.string().min(1)).max(MAX_INSPECTION_TARGETS).optional(),
    urls: z
      .array(z.string().min(1).max(2048))
      .max(MAX_INSPECTION_TARGETS)
      .optional(),
  })
  .strict();

/**
 * Asks Google about 1 to 10 pages and stores the answers. One entry per
 * target in `results`; a target that fails does not fail the call.
 */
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
    return await inspectUrls(session.user.id, cuid as string, {
      ...body.data,
      source: "user",
    });
  } catch (error) {
    handleServiceError(error);
  }
});
