import {
  createError,
  defineEventHandler,
  getRouterParams,
  readValidatedBody,
} from "h3";

import { connectGscProperty } from "#server/services/gsc/connect";
import { requireProjectAccess } from "#server/services/projects/access";
import { auth } from "#server/utils/auth";
import { gscConnectBodySchema } from "#server/utils/gsc-connect-input";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({
    headers: event.headers,
  });
  if (!session) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event) as { cuid: string };

  // Resolve/authorize the project BEFORE validating the body, preserving the
  // ordering this endpoint has always had (and the ordering
  // page-groups/index.post.ts documents for the same reason): a request
  // carrying both a bad body and a nonexistent/foreign project cuid must
  // still 404, so a 400 never tells an attacker that the cuid was real.
  // `connectGscProperty` resolves ownership again — one extra single-row
  // indexed lookup on an operation that already enqueues seven backfill jobs.
  try {
    await requireProjectAccess(session.user!.id, cuid, "google.connect");
  } catch (error) {
    handleServiceError(error);
  }

  const body = await readValidatedBody(event, gscConnectBodySchema.safeParse);
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  try {
    return await connectGscProperty(session.user!.id, cuid, body.data);
  } catch (error) {
    handleServiceError(error);
  }
});
