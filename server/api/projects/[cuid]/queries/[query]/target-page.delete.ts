import { auth } from "#server/utils/auth";
import { clearKeywordQueryTargetPageForUser } from "#server/utils/project-keyword-target-pages";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, query } = getRouterParams(event);
  if (typeof cuid !== "string" || typeof query !== "string") {
    throw createError({ statusCode: 404 });
  }

  return clearKeywordQueryTargetPageForUser({
    userId: session.user.id,
    projectCuid: cuid,
    keywordQueryCuidOrText: query,
  });
});
