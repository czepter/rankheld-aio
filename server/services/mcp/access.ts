import type { ProjectRow } from "#server/repositories/project.repo";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";

import type { Capability } from "~~/shared/utils/project-capabilities";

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
 * May this MCP caller do `capability` in this project? Asked before any tool or
 * resource touches it; the services behind them keep their own access check.
 *
 * Throws the same `ServiceError(404)` for a foreign project, an unknown one
 * and an own one outside the credential's selection.
 */
export async function requireMcpProjectAccess(
  principal: McpAccessPrincipal,
  projectCuid: string,
  capability: Capability,
): Promise<ProjectRow> {
  // The credential's selection comes first: a project outside it must look
  // the same as an unknown one, whatever role the person holds there.
  if (principal.projectCuids && !principal.projectCuids.includes(projectCuid)) {
    throw new ServiceError(404, "Project not found");
  }
  return requireProjectAccess(principal.userId, projectCuid, capability);
}
