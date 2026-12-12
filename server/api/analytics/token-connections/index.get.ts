import { createError } from "h3";

import { listTokenConnections } from "#server/services/analytics/token-connections";
import { auth } from "#server/utils/auth";

/** The user's token connections. Never the tokens. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  return listTokenConnections(session.user.id);
});
