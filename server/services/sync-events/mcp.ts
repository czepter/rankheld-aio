import * as syncEventRepo from "#server/repositories/sync-event.repo";
import { requireOwnedProject } from "#server/services/projects/ownership";

/**
 * MCP-facing sync-event service, relocated from
 * server/utils/mcp/tools/handlers.ts (sub-project 3, Task 5), backing
 * `rankheld_list_sync_events`. This is a pure relocation — the cursor
 * pagination defect (see server/repositories/sync-event.repo.ts) is fixed
 * separately, in its own commit.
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
  const project = await requireOwnedProject(input.userId, input.projectCuid);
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
      rows.length > input.limit ? String(rows[input.limit]!.id) : null,
  };
}
