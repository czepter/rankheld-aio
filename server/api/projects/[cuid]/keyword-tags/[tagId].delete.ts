import {
  createError,
  defineEventHandler,
  getQuery,
  getRouterParams,
} from "h3";

import { deleteTag } from "#server/services/research/keyword-tags";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/**
 * Deletes a tag. A tag on keywords is 409 `tag_in_use` with how many saved and
 * tracked keywords carry it; `?force=1` deletes it anyway and removes it from
 * them.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid, tagId } = getRouterParams(event);
  const id = Number(tagId);
  if (!Number.isInteger(id) || id <= 0) {
    throw createError({ statusCode: 400, statusMessage: "Invalid tag id" });
  }
  const force = ["1", "true"].includes(String(getQuery(event).force ?? ""));
  try {
    return await deleteTag(session.user.id, cuid as string, id, { force });
  } catch (error) {
    handleServiceError(error);
  }
});
