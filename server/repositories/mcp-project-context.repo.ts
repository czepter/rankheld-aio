import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import { mcpProjectContexts } from "#server/db/schema.postgres";

export type McpProjectContextEntry = {
  contextKey: string;
  content: string;
};

/**
 * Persisted MCP agent context rows for a project, scoped to the requesting
 * user (context is per-user, not shared across a project's collaborators).
 * Ordered by `contextKey` so callers get a stable, deterministic join order.
 */
export async function listByProjectAndUser(
  projectId: number,
  userId: string,
): Promise<McpProjectContextEntry[]> {
  return db
    .select({
      contextKey: mcpProjectContexts.contextKey,
      content: mcpProjectContexts.content,
    })
    .from(mcpProjectContexts)
    .where(
      and(
        eq(mcpProjectContexts.projectId, projectId),
        eq(mcpProjectContexts.userId, userId),
      ),
    )
    .orderBy(mcpProjectContexts.contextKey);
}
