import { ServiceError } from "#server/services/errors";
import { resolveTrackedKeywordGroup, updateTrackedKeywordGroup } from "#server/services/serp/group-writes";
import { auth } from "#server/utils/auth";
import { keywordGroupBodySchema } from "#server/utils/keyword-group-rule-input";

function throwAsHttpError(error: unknown): never {
  if (error instanceof ServiceError) {
    throw createError(
      error.statusCode < 500
        ? { statusCode: error.statusCode, statusMessage: error.message }
        : { statusCode: error.statusCode },
    );
  }
  throw error;
}

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const cuid = getRouterParam(event, "cuid");
  if (!cuid) throw createError({ statusCode: 404 });

  const groupId = getRouterParam(event, "groupId") as string;

  // Resolve/authorize the group BEFORE validating the body: a request with
  // both an invalid body and a nonexistent/foreign groupId must still 404,
  // not 400 — see server/services/serp/group-writes.ts#resolveTrackedKeywordGroup.
  try {
    await resolveTrackedKeywordGroup(session.user.id, cuid, groupId);
  } catch (error) {
    throwAsHttpError(error);
  }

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
    throwAsHttpError(error);
  }
});
