import { defineEventHandler, getRouterParams, readBody } from "h3";

import { ServiceError } from "#server/services/errors";
import { connectGscProperty } from "#server/services/gsc/connect";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({
    headers: event.headers,
  });
  if (!session) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event) as { cuid: string };
  const body = await readBody(event);

  const {
    gscConnectionId,
    propertyUrl,
    propertyType,
    backfillMonths,
    reconnect,
  } =
    body as {
      gscConnectionId: number;
      propertyUrl: string;
      propertyType: string;
      backfillMonths: number;
      reconnect?: boolean;
    };

  try {
    return await connectGscProperty(session.user!.id, cuid, {
      gscConnectionId,
      propertyUrl,
      propertyType,
      backfillMonths,
      reconnect,
    });
  } catch (error) {
    if (error instanceof ServiceError) {
      throw createError({ statusCode: error.statusCode, message: error.message });
    }
    throw error;
  }
});
