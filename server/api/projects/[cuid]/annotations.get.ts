import {
  getProjectAnnotations,
  getProjectAnnotationsDataStartDate,
} from "#server/services/annotations/reads";
import { ServiceError } from "#server/services/errors";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const projectCuid = getRouterParam(event, "cuid");
  if (!projectCuid) throw createError({ statusCode: 404 });

  const query = getQuery(event);
  const startDate =
    typeof query.startDate === "string" ? query.startDate : null;
  const endDate = typeof query.endDate === "string" ? query.endDate : null;
  const keyword =
    typeof query.keyword === "string" ? query.keyword.trim() : "";
  const page = typeof query.page === "string" ? query.page.trim() : "";

  try {
    const [dataStartDate, annotations] = await Promise.all([
      getProjectAnnotationsDataStartDate(session.user.id, projectCuid),
      getProjectAnnotations(session.user.id, projectCuid, {
        startDate,
        endDate,
        keyword,
        page,
      }),
    ]);

    return { dataStartDate, annotations };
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
