import { ServiceError } from "#server/services/errors";
import { updateTrackedKeywordGroup } from "#server/services/serp/group-writes";
import { auth } from "#server/utils/auth";
import { keywordGroupBodySchema } from "#server/utils/keyword-group-rule-input";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const cuid = getRouterParam(event, "cuid");
  if (!cuid) throw createError({ statusCode: 404 });

  const groupId = getRouterParam(event, "groupId") as string;

  const body = await readValidatedBody(event, keywordGroupBodySchema.safeParse);
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body", data: body.error.flatten() });
  }

  try {
    return await updateTrackedKeywordGroup(session.user.id, cuid, groupId, {
      name: body.data.name,
      rules: body.data.rules,
    });
  } catch (error) {
    if (error instanceof ServiceError) {
      throw createError(
        error.statusCode < 500
          ? { statusCode: error.statusCode, statusMessage: error.message }
          : { statusCode: error.statusCode },
      );
    }
    throw error;
  }
});
