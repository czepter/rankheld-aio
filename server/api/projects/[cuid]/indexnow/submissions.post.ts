import {
  createError,
  defineEventHandler,
  getRouterParams,
  readValidatedBody,
} from "h3";
import { z } from "zod";

import { requireOwnedProject } from "#server/services/projects/ownership";
import { submitUrls } from "#server/services/indexnow/submit";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import { INDEXNOW_CLIENT_SOURCES } from "~~/shared/utils/indexnow";

// No key and no host in the body, ever: both come from the project's own row.
// The URL count is bounded loosely here so a body cannot grow without limit;
// the service rejects more than 10,000 with a message that names the limit.
const bodySchema = z
  .object({
    source: z.enum(INDEXNOW_CLIENT_SOURCES),
    urls: z.array(z.string().max(4096)).max(50_000).optional(),
    pageIds: z.array(z.number().int().positive()).max(50_000).optional(),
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
    await requireOwnedProject(session.user.id, cuid as string);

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
