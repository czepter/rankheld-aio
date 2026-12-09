import { createError, defineEventHandler, getRouterParams } from "h3";

import { refreshSitemap } from "#server/services/sitemaps/manage";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

/** Read one sitemap again now. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, sitemapCuid } = getRouterParams(event);

  try {
    return await refreshSitemap(
      session.user.id,
      cuid as string,
      sitemapCuid as string,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
