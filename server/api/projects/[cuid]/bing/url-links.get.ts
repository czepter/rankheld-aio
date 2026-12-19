import {
  assertBingReadAccess,
  getBingUrlLinks,
} from "#server/services/bing/read";
import { auth } from "#server/utils/auth";
import { bingUrlLinksQuerySchema } from "#server/utils/bing-read-input";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    await assertBingReadAccess(session.user.id, cuid as string);
    const parsed = bingUrlLinksQuerySchema.safeParse(getQuery(event));
    if (!parsed.success) {
      throw createError({ statusCode: 400, statusMessage: "invalid_query" });
    }
    return await getBingUrlLinks(session.user.id, cuid as string, parsed.data);
  } catch (error) {
    handleServiceError(error);
  }
});
