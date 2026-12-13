import {
  createError,
  defineEventHandler,
  getQuery,
  getRouterParams,
  setResponseHeaders,
} from "h3";
import { z } from "zod";

import { exportPageLighthouse } from "#server/services/cwv/lighthouse-detail";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

const querySchema = z.object({
  /** `both` puts mobile and desktop into one file. */
  device: z.enum(["mobile", "desktop", "both"]).default("mobile"),
  category: z
    .enum(["performance", "accessibility", "best-practices", "seo"])
    .optional(),
});

/** The failed audits of a page as JSON, all or one category. */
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
    const file = await exportPageLighthouse(
      session.user.id,
      cuid,
      slug,
      query.data,
    );
    setResponseHeaders(event, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file.fileName}"`,
    });
    return file.body;
  } catch (error) {
    handleServiceError(error);
  }
});
