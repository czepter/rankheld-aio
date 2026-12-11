import { startSerpPreview } from "#server/services/research/serp-preview";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";
import { SerpPreviewRequestSchema } from "~~/shared/utils/serp-preview";

/**
 * Starts a result page preview. 201 with a new pending preview; 200 with the
 * stored (cached) or pending preview that already answers the request. Refused
 * with 402 `spend_limit_reached`, 422 `cost_above_max`, 429 `too_many_pending`
 * or 503 `provider_not_configured`; nothing is posted then.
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
    const result = await startSerpPreview(
      session.user.id,
      cuid,
      body.data as never,
      "ui",
    );
    setResponseStatus(event, result.created ? 201 : 200);
    return result;
  } catch (error) {
    handleServiceError(error);
  }
});
