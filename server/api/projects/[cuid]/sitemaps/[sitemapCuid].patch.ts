import {
  createError,
  defineEventHandler,
  getRouterParams,
  readValidatedBody,
} from "h3";
import { z } from "zod";

import { setSitemapState } from "#server/services/sitemaps/manage";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

const bodySchema = z
  .object({ state: z.enum(["active", "ignored", "removed"]) })
  .strict();

/** Ignore a sitemap, read it again, or take it out of the list. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, sitemapCuid } = getRouterParams(event);

  const body = await readValidatedBody(event, bodySchema.safeParse);
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  try {
    await setSitemapState(
      session.user.id,
      cuid as string,
      sitemapCuid as string,
      body.data.state,
    );
    return { state: body.data.state };
  } catch (error) {
    handleServiceError(error);
  }
});
