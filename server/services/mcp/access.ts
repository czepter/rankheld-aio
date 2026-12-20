import type { ProjectRow } from "#server/repositories/project.repo";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";

/**
 * Who is calling, as far as project access is concerned. Says nothing about
 * how the caller authenticated.
 */
export type McpAccessPrincipal = {
  userId: string;
  /** Set when the credential is limited to these projects. */
  projectCuids?: readonly string[] | null;
};

/**
 * May this MCP caller act on this project? Asked before any tool or resource
 * touches it; the services behind them keep their own ownership check.
 *
 * Throws the same `ServiceError(404)` for a foreign project, an unknown one
 * and an own one outside the credential's selection.
 */
export async function requireMcpProjectAccess(
  principal: McpAccessPrincipal,
  projectCuid: string,
): Promise<ProjectRow> {
  const project = await requireProjectAccess(
    principal.userId,
    projectCuid,
    "project.read",
  );
  if (
    principal.projectCuids &&
    !principal.projectCuids.includes(project.cuid)
  ) {
    throw new ServiceError(404, "Project not found");
  }
  return project;
}
