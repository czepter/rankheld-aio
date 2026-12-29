import { createError, defineEventHandler, readBody } from "h3";

import { createProject } from "#server/services/projects/create";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const raw = await readBody(event).catch(() => undefined);
  const body =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as { name?: string; rootUrl?: string; url?: string })
      : {};

  try {
    return await createProject(session.user.id, body);
  } catch (error) {
    handleServiceError(error);
  }
});
