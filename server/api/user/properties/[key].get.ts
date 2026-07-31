import { auth } from "#server/utils/auth";
import {
  getUserPropertyValue,
  parseUserPropertyKey,
} from "#server/services/users/properties";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const key = parseUserPropertyKey(getRouterParam(event, "key"));
  if (!key) throw createError({ statusCode: 404 });

  return {
    key,
    value: await getUserPropertyValue({ key, userId: session.user.id }),
  };
});
