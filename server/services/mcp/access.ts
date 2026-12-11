import type { ProjectRow } from "#server/repositories/project.repo";
import { requireOwnedProject } from "#server/services/projects/ownership";

/**
 * Who is calling, as far as project access is concerned. Says nothing about
 * how the caller authenticated.
 */
export type McpAccessPrincipal = { userId: string };

/**
 * May this MCP caller act on this project? Asked before any tool or resource
 * touches it; the services behind them keep their own ownership check.
 *
 * Throws the same `ServiceError(404)` for a foreign and an unknown project.
 */
export function requireMcpProjectAccess(
  principal: McpAccessPrincipal,
  projectCuid: string,
): Promise<ProjectRow> {
  return requireOwnedProject(principal.userId, projectCuid);
}
