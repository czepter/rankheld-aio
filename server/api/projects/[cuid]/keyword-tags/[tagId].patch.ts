import {
  createError,
  defineEventHandler,
  getRouterParams,
  readBody,
} from "h3";

import { updateTag } from "#server/services/research/keyword-tags";
import { auth } from "#server/utils/auth";
import { tagPatchBodySchema } from "#server/utils/saved-keywords-body";
import { handleServiceError } from "#server/utils/service-error-http";

/** Renames a tag or changes its colour. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid, tagId } = getRouterParams(event);
  const id = Number(tagId);
  if (!Number.isInteger(id) || id <= 0) {
    throw createError({ statusCode: 400, statusMessage: "Invalid tag id" });
  }
  const body = tagPatchBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    return await updateTag(session.user.id, cuid as string, id, body.data);
  } catch (error) {
    handleServiceError(error);
  }
});
