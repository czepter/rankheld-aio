import * as workerTaskEventRepo from "#server/repositories/worker-task-event.repo";

function normalizeDate(value: Date | number | string | null) {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  if (typeof value === "string") return new Date(value).toISOString();
  return null;
}

export type WorkerTaskEventQuery = {
  page: number;
  pageSize: number;
  taskName: string | null;
  eventType: string | null;
  status: string | null;
  source: string | null;
};

export async function listWorkerTaskEvents(query: WorkerTaskEventQuery) {
  const page = Math.max(1, query.page);
  const pageSize = Math.min(100, Math.max(1, query.pageSize));

  const rows = await workerTaskEventRepo.listPaged(
    {
      taskName: query.taskName,
      eventType: query.eventType,
      status: query.status,
      source: query.source,
    },
    page,
    pageSize,
  );

  return {
    rows: rows.map((row) => ({
      ...row,
      createdAt: normalizeDate(row.createdAt),
    })),
    page,
    pageSize,
  };
}

export type SerpKeywordTasksQuery = {
  page: number;
  pageSize: number;
};

export async function listSerpKeywordTasks(
  serpKeywordId: number,
  query: SerpKeywordTasksQuery,
) {
  const page = Math.max(1, query.page);
  const pageSize = Math.min(100, Math.max(1, query.pageSize));

  const rows = await workerTaskEventRepo.listBySerpKeywordId(
    serpKeywordId,
    page,
    pageSize,
  );

  return {
    rows: rows.map((row) => {
      const summary = row.summary as {
        cost?: number;
        resultCount?: number;
        providerTaskId?: string | null;
      } | null;
      return {
        id: row.id,
        createdAt: normalizeDate(row.createdAt),
        status: row.status,
        cost: summary?.cost ?? null,
        resultCount: summary?.resultCount ?? null,
        providerTaskId: summary?.providerTaskId ?? null,
      };
    }),
    page,
    pageSize,
  };
}
