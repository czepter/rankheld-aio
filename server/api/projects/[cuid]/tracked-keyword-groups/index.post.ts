import { createTrackedKeywordGroup } from "#server/services/serp/group-writes";
import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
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

  // Resolve/authorize the project BEFORE validating the body: a request with
  // both an invalid body and a nonexistent/foreign project cuid must still
  // 404, matching the pre-service-extraction ordering.
  try {
    await requireOwnedProject(session.user.id, cuid);
  } catch (error) {
    throwAsHttpError(error);
  }

  const body = await readValidatedBody(event, keywordGroupBodySchema.safeParse);
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body", data: body.error.flatten() });
  }

  try {
    const group = await createTrackedKeywordGroup(session.user.id, cuid, {
      name: body.data.name,
      rules: body.data.rules,
    });

    return group;
  } catch (error) {
    throwAsHttpError(error);
  }
});
