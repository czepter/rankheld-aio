import { createTrackedKeywordGroup } from "#server/services/serp/group-writes";
import { requireProjectAccess } from "#server/services/projects/access";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import { keywordGroupBodySchema } from "#server/utils/keyword-group-rule-input";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const cuid = getRouterParam(event, "cuid");
  if (!cuid) throw createError({ statusCode: 404 });

  // Resolve/authorize the project BEFORE validating the body: a request with
  // both an invalid body and a nonexistent/foreign project cuid must still
  // 404, matching the pre-service-extraction ordering.
  try {
    await requireProjectAccess(session.user.id, cuid, "project.write");
  } catch (error) {
    handleServiceError(error);
  }

  const body = await readValidatedBody(event, keywordGroupBodySchema.safeParse);
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  try {
    const group = await createTrackedKeywordGroup(session.user.id, cuid, {
      name: body.data.name,
      rules: body.data.rules,
    });

    return group;
  } catch (error) {
    handleServiceError(error);
  }
});
