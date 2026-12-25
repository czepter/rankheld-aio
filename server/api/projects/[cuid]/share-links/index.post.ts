import { z } from "zod";

import { createShareLink } from "#server/services/share/links";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";
import {
  SHARE_AREAS,
  SHARE_EXPIRY_DAYS,
  SHARE_LOCALES,
  SHARE_PERIOD_DAYS,
  SHARE_VIEWS,
} from "~~/shared/types/share";

const bodySchema = z.strictObject({
  view: z.enum(SHARE_VIEWS),
  targetId: z.string().min(1).max(64).optional(),
  areas: z.array(z.enum(SHARE_AREAS)).min(1).max(SHARE_AREAS.length).optional(),
  periodDays: z.literal(SHARE_PERIOD_DAYS),
  expiresInDays: z.literal(SHARE_EXPIRY_DAYS).nullable(),
  locale: z.enum(SHARE_LOCALES),
});

/** Creates a share link. Its address is in this answer only. Owner only. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const cuid = getRouterParam(event, "cuid");
  if (!cuid) throw createError({ statusCode: 404 });

  const body = await readValidatedBody(event, bodySchema.safeParse);
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  try {
    const created = await createShareLink(session.user.id, cuid, body.data);
    setResponseStatus(event, 201);
    return created;
  } catch (error) {
    handleServiceError(error);
  }
});
