import * as syncEventRepo from "#server/repositories/sync-event.repo";
import { requireProjectAccess } from "#server/services/projects/access";

/**
 * MCP-facing sync-event service, relocated from
 * server/utils/mcp/tools/handlers.ts (sub-project 3, Task 5), backing
 * `rankheld_list_sync_events`.
 *
 * `nextCursor` is the id of the LAST item ON this page (`items`), not the
 * first excluded row (`rows[input.limit]`) — with `desc(id)` ordering and
 * the repository's `lt(id, cursorId)` filter, the next page must start
 * strictly older than what was already returned. Using the excluded row's
 * id here would silently drop it (the mirror of the projects-list defect
 * fixed in commit 586c50d).
 */

export type McpSyncEventDto = {
  cuid: string;
  type: string;
  title: string;
  detail: string | null;
  metadata: unknown;
  createdAt: string;
};

export async function listSyncEventsForUser(input: {
  userId: string;
  projectCuid: string;
  limit: number;
  cursor?: string;
}): Promise<{ items: McpSyncEventDto[]; nextCursor: string | null }> {
  const project = await requireProjectAccess(
    input.userId,
    input.projectCuid,
    "project.read",
  );
  const cursorId = input.cursor ? Number(input.cursor) : null;

  const rows = await syncEventRepo.listByProjectPaged(project.id, {
    cursorId,
    limit: input.limit + 1,
  });
  const items = rows.slice(0, input.limit);

  return {
    items: items.map((event) => ({
      cuid: event.cuid,
      type: event.type,
      title: event.title,
      detail: event.detail,
      metadata: event.metadata,
      createdAt: event.createdAt.toISOString(),
    })),
    nextCursor:
      rows.length > input.limit ? String(items[items.length - 1]!.id) : null,
  };
}
