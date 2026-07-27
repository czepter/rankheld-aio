import * as mcpProjectContextRepo from "#server/repositories/mcp-project-context.repo";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { getProjectSyncStatus } from "#server/services/projects/sync-status";

export type ProjectContext = {
  cuid: string;
  name: string;
  rootUrl: string;
  syncStatus: string | null;
  gscProperty: string | null;
  latestSyncAt: Date | null;
  /**
   * Rendered as `## <contextKey>\n\n<content>` blocks joined by a blank line,
   * ordered by contextKey; `null` when the project has no persisted context.
   */
  persistedContext: string | null;
};

/**
 * Domain-level MCP project context for a user: ownership-scoped project row,
 * its sync-status, and its persisted agent context, ready for an adapter to
 * serialize into whatever wire shape its transport needs.
 *
 * Throws `ServiceError(404)` (via `requireOwnedProject`) when the project
 * does not exist or is not owned by this user.
 */
export async function getProjectContext(
  userId: string,
  projectCuid: string,
  now: Date = new Date(),
): Promise<ProjectContext> {
  const project = await requireOwnedProject(userId, projectCuid);

  const syncStatus = await getProjectSyncStatus(project.id, now);
  const contextRows = await mcpProjectContextRepo.listByProjectAndUser(
    project.id,
    userId,
  );

  const persistedContext = contextRows.length
    ? contextRows
        .map((row) => `## ${row.contextKey}\n\n${row.content}`)
        .join("\n\n")
    : null;

  return {
    cuid: project.cuid,
    name: project.name,
    rootUrl: project.rootUrl,
    syncStatus: syncStatus.syncStatus,
    gscProperty: syncStatus.gscProperty,
    latestSyncAt: syncStatus.latestSyncAt,
    persistedContext,
  };
}
