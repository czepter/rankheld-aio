import { and, eq, sql } from "drizzle-orm";

import { db } from "#server/db";
import { mcpProjectContexts } from "#server/db/schema.postgres";

export type McpProjectContextEntry = {
  contextKey: string;
  content: string;
};

export type McpProjectContextRow = typeof mcpProjectContexts.$inferSelect;
export type NewMcpProjectContextRow = typeof mcpProjectContexts.$inferInsert;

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

/**
 * Inserts a project/user/contextKey context row, or overwrites the existing
 * one's content/contentType/sourceClientId/updatedAt on conflict. Consumed
 * by the MCP `projectContextRepository.upsertProjectContextForUser`
 * (`rankheld_set_project_context`). Returns the full row — the caller
 * decides which fields to expose (the current adapter only surfaces `cuid`).
 */
export async function upsert(
  values: NewMcpProjectContextRow,
): Promise<McpProjectContextRow> {
  const rows = await db
    .insert(mcpProjectContexts)
    .values(values)
    .onConflictDoUpdate({
      target: [
        mcpProjectContexts.projectId,
        mcpProjectContexts.userId,
        mcpProjectContexts.contextKey,
      ],
      set: {
        content: values.content,
        contentType: values.contentType,
        sourceClientId: values.sourceClientId,
        updatedAt: sql`now()`,
      },
    })
    .returning();

  return rows[0]!;
}
