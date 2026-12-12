import { getSerpPreview } from "#server/services/research/serp-preview";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/**
 * One preview with its rows, features and the project's own highlighting
 * (computed now, so a competitor added later shows on reopening). A preview of
 * another project answers 404.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const cuid = getRouterParam(event, "cuid") as string;
  const previewCuid = getRouterParam(event, "previewCuid") as string;
  try {
    return await getSerpPreview(session.user.id, cuid, previewCuid);
  } catch (error) {
    handleServiceError(error);
  }
});
