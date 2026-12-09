import {
  createError,
  defineEventHandler,
  getRouterParams,
  readValidatedBody,
} from "h3";
import { z } from "zod";

import { addSitemap } from "#server/services/sitemaps/manage";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

const bodySchema = z.object({ url: z.string().min(1).max(2048) }).strict();

/** Add a sitemap by its address. */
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
    return await addSitemap(session.user.id, cuid as string, body.data.url);
  } catch (error) {
    handleServiceError(error);
  }
});
