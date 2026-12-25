import { z } from "zod";

import { setWeeklyReport } from "#server/services/notifications/weekly-report";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

const bodySchema = z.strictObject({ enabled: z.boolean() });

/** Switches the project's weekly report on or off. Owner only. */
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
    return await setWeeklyReport(session.user.id, cuid, body.data.enabled);
  } catch (error) {
    handleServiceError(error);
  }
});
