import { listSerpPreviews } from "#server/services/research/serp-preview";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** The newest previews of the project, for "Letzte Vorschauen". */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const cuid = getRouterParam(event, "cuid") as string;
  const limit = Number(getQuery(event).limit ?? 20);
  try {
    return await listSerpPreviews(
      session.user.id,
      cuid,
      Number.isFinite(limit) ? limit : 20,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
