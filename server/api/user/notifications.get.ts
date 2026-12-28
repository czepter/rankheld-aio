import { createError, defineEventHandler, getQuery } from "h3";

import { getUserInbox } from "#server/services/notifications/inbox";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const rawTeam = getQuery(event).team;
  if (rawTeam !== undefined && typeof rawTeam !== "string") {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid team parameter",
    });
  }
  const teamCuid = rawTeam === "" ? undefined : rawTeam;

  try {
    /* The user comes from the session alone; `team` only narrows to one team the user is in. */
    return await getUserInbox(session.user.id, new Date(), teamCuid);
  } catch (error) {
    handleServiceError(error);
  }
});
