import { createError, defineEventHandler, readBody } from "h3";

import { ServiceError } from "#server/services/errors";
import { createProject } from "#server/services/projects/create";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const body = await readBody<{ name?: string; rootUrl?: string; url?: string }>(
    event,
  );

  try {
    return await createProject(session.user.id, body);
  } catch (error) {
    if (error instanceof ServiceError) {
      throw createError({ statusCode: error.statusCode, message: error.message });
    }
    throw error;
  }
});
