import * as mcpProjectContextRepo from "#server/repositories/mcp-project-context.repo";
import { requireProjectAccess } from "#server/services/projects/access";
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
 * Throws `ServiceError(404)` (via `requireProjectAccess`) when the project
 * does not exist or is not owned by this user.
 */
export async function getProjectContext(
  userId: string,
  projectCuid: string,
  now: Date = new Date(),
): Promise<ProjectContext> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );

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

export type ProjectContextUpsertInput = {
  userId: string;
  clientId: string;
  projectCuid: string;
  contextKey: string;
  content: string;
  contentType: string;
};

/**
 * Domain-level MCP project-context upsert, relocated from
 * server/utils/mcp/tools/handlers.ts (sub-project 3, Task 5). Backs
 * `rankheld_set_project_context`. Throws `ServiceError(404)` (via
 * `requireProjectAccess`) when the project does not exist or is not owned by
 * this user.
 */
export async function upsertProjectContextForUser(
  input: ProjectContextUpsertInput,
): Promise<{ cuid: string }> {
  const project = await requireProjectAccess(
    input.userId,
    input.projectCuid,
    "project.write",
  );

  const row = await mcpProjectContextRepo.upsert({
    projectId: project.id,
    userId: input.userId,
    contextKey: input.contextKey,
    content: input.content,
    contentType: input.contentType,
    visibility: "private",
    sourceClientId: input.clientId,
  });

  return { cuid: row.cuid };
}
