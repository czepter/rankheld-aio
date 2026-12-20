import {
  createError,
  defineEventHandler,
  getRouterParams,
  readValidatedBody,
  setResponseHeader,
} from "h3";
import { z } from "zod";

import { requireProjectAccess } from "#server/services/projects/access";
import { submitUrls } from "#server/services/indexnow/submit";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import { indexNowRetryAfterSeconds } from "#server/utils/indexnow-rate-limit";
import {
  INDEXNOW_CLIENT_SOURCES,
  INDEXNOW_MAX_URLS_PER_REQUEST,
} from "~~/shared/utils/indexnow";

// No key and no host in the body, ever: both come from the project's own row.
// The body is bounded here (10,000 URLs of 2,048 characters at most), so it
// cannot grow without limit before the service looks at it.
const bodySchema = z
  .object({
    source: z.enum(INDEXNOW_CLIENT_SOURCES),
    urls: z
      .array(z.string().max(2048))
      .max(INDEXNOW_MAX_URLS_PER_REQUEST)
      .optional(),
    pageIds: z
      .array(z.number().int().positive())
      .max(INDEXNOW_MAX_URLS_PER_REQUEST)
      .optional(),
    sitemap: z.enum(["new", "new_and_changed"]).optional(),
  })
  .strict();

/** Tells the search engines about URLs of the project. */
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

    const retryAfter = await indexNowRetryAfterSeconds(
      "submit",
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

    const body = await readValidatedBody(event, bodySchema.safeParse);
    if (!body.success) {
      throw createError({
        statusCode: 400,
        statusMessage: "Invalid body",
        data: body.error.flatten(),
      });
    }

    return await submitUrls(session.user.id, cuid as string, body.data);
  } catch (error) {
    handleServiceError(error);
  }
});
