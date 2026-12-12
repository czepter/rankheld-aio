import {
  createError,
  defineEventHandler,
  getRouterParams,
  readBody,
} from "h3";

import { previewImport } from "#server/services/research/saved-keyword-import";
import { auth } from "#server/utils/auth";
import { importPreviewBodySchema } from "#server/utils/saved-keywords-body";
import { handleServiceError } from "#server/utils/service-error-http";

/**
 * What an import would do: counts per status, the rows that are not new, the
 * tag, the capacity and the price of fetching metrics. No write, no provider
 * call.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = importPreviewBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    return await previewImport(session.user.id, cuid as string, body.data);
  } catch (error) {
    handleServiceError(error);
  }
});
