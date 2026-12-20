import {
  createError,
  defineEventHandler,
  getRouterParams,
  readValidatedBody,
  setResponseHeader,
} from "h3";
import { z } from "zod";

import { BING_SUBMIT_MAX_URLS } from "#server/services/bing/limits";
import {
  previewBingSubmission,
  submitBingUrls,
} from "#server/services/bing/submit";
import { requireProjectAccess } from "#server/services/projects/access";
import { auth } from "#server/utils/auth";
import { bingSubmitRetryAfterSeconds } from "#server/utils/bing-rate-limit";
import { handleServiceError } from "#server/utils/service-error-http";

// The body is bounded here (500 URLs of 2,048 characters at most), so it
// cannot grow without limit before the service looks at it. The site comes
// from the project's own row, never from the body.
const bodySchema = z
  .object({
    urls: z.array(z.string().max(2048)).min(1).max(BING_SUBMIT_MAX_URLS),
    preview: z.boolean().optional(),
  })
  .strict();

/** Asks Bing to list URLs of the project, or shows what would be sent. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    // Ownership before the body, so a project that is not the caller's is a
    // 404 whatever the body says.
    await requireProjectAccess(
      session.user.id,
      cuid as string,
      "project.write",
    );

    const body = await readValidatedBody(event, bodySchema.safeParse);
    if (!body.success) {
      throw createError({
        statusCode: 400,
        statusMessage: "Invalid body",
        data: body.error.flatten(),
      });
    }

    if (body.data.preview) {
      return await previewBingSubmission(session.user.id, cuid as string, {
        urls: body.data.urls,
      });
    }

    const retryAfter = await bingSubmitRetryAfterSeconds(
      session.user.id,
      cuid as string,
    );
    if (retryAfter !== null) {
      setResponseHeader(event, "retry-after", retryAfter);
      throw createError({
        statusCode: 429,
        statusMessage: "Too many submissions for this project, try again later",
        data: { retryAfterSeconds: retryAfter },
      });
    }

    return await submitBingUrls(session.user.id, cuid as string, {
      urls: body.data.urls,
      source: "ui",
    });
  } catch (error) {
    handleServiceError(error);
  }
});
