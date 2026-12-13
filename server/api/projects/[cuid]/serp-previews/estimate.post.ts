import { estimateSerpPreview } from "#server/services/research/serp-preview";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";
import { SerpPreviewRequestSchema } from "~~/shared/utils/serp-preview";

/**
 * What a result page preview would cost, and whether a stored or pending
 * preview already answers the request. Writes nothing and calls no provider.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const cuid = getRouterParam(event, "cuid") as string;
  const body = SerpPreviewRequestSchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, message: "Invalid request" });
  }
  try {
    return await estimateSerpPreview(session.user.id, cuid, body.data as never);
  } catch (error) {
    handleServiceError(error);
  }
});
