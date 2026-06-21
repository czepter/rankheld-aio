import { auth } from "#server/utils/auth";
import {
  loadProjectAnnotationTimeline,
  loadProjectForUser,
} from "#server/utils/project-performance-annotations";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const projectCuid = getRouterParam(event, "cuid");
  if (!projectCuid) throw createError({ statusCode: 404 });

  const project = await loadProjectForUser(projectCuid, session.user.id);

  return loadProjectAnnotationTimeline({ projectId: project.id });
});
