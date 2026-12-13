import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";
import { z } from "zod";

import { getPageLighthouse } from "#server/services/cwv/lighthouse-detail";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";
import { isBrowserlessConfigured } from "#server/workers/lib/browserless";

const querySchema = z.object({
  device: z.enum(["mobile", "desktop"]).default("mobile"),
});

/** Scores, metrics and failed audits of a page, for one device. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid, slug } = getRouterParams(event) as {
    cuid: string;
    slug: string;
  };
  const query = querySchema.safeParse(getQuery(event));
  if (!query.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid query" });
  }

  try {
    const result = await getPageLighthouse(
      session.user.id,
      cuid,
      slug,
      query.data.device,
    );
    // Without the measuring service nothing will ever be measured.
    return { ...result, serviceConfigured: isBrowserlessConfigured() };
  } catch (error) {
    handleServiceError(error);
  }
});
