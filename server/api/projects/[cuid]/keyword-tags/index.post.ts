import {
  createError,
  defineEventHandler,
  getRouterParams,
  readBody,
  setResponseStatus,
} from "h3";

import { createTag } from "#server/services/research/keyword-tags";
import { auth } from "#server/utils/auth";
import { tagCreateBodySchema } from "#server/utils/saved-keywords-body";
import { handleServiceError } from "#server/utils/service-error-http";

/** Creates a tag in the project's one tag set. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = tagCreateBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    const tag = await createTag(session.user.id, cuid as string, body.data);
    setResponseStatus(event, 201);
    return tag;
  } catch (error) {
    handleServiceError(error);
  }
});
