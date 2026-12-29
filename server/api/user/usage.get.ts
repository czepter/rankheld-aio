import { createError, defineEventHandler } from "h3";

import { getUserUsage } from "#server/services/users/usage";
import { handleServiceError } from "#server/utils/service-error-http";
import { parseTeamQuery } from "#server/utils/team-query";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const teamCuid = parseTeamQuery(event);

  try {
    /* The user comes from the session alone; `team` only narrows to one team the user is in. */
    return await getUserUsage(session.user.id, teamCuid);
  } catch (error) {
    handleServiceError(error);
  }
});
