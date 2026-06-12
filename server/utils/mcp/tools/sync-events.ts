import type { McpRequestAuth } from "../auth";

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

type ListSyncEventsInput = {
  project_cuid: string;
  limit?: number;
  cursor?: string;
};

export type McpSyncEventRepository = {
  listSyncEventsForUser(input: {
    userId: string;
    projectCuid: string;
    limit: number;
    cursor?: string;
  }): Promise<{ items: unknown[]; nextCursor: string | null }>;
};

function clampLimit(value: unknown) {
  return Math.min(
    MAX_LIMIT,
    Math.max(
      1,
      typeof value === "number" && Number.isFinite(value)
        ? value
        : DEFAULT_LIMIT,
    ),
  );
}

export async function rankheldListSyncEvents(
  input: ListSyncEventsInput,
  auth: McpRequestAuth,
  repository: McpSyncEventRepository,
) {
  const result = await repository.listSyncEventsForUser({
    userId: auth.userId,
    projectCuid: input.project_cuid,
    limit: clampLimit(input.limit),
    cursor: input.cursor,
  });

  return {
    events: result.items,
    nextCursor: result.nextCursor,
  };
}
