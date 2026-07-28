import * as workerTaskEventRepo from "#server/repositories/worker-task-event.repo";

import type { WorkerTaskEventFilters } from "#server/repositories/worker-task-event.repo";

/**
 * Backs server/utils/mcp/admin/tools/task-events.ts's admin_query_task_events
 * MCP tool (sub-project 5, workers-onto-service-layer: server/utils/mcp/**
 * is an adapter layer by this codebase's architecture, so it may not query a
 * repository directly). Deliberately NOT the same function as
 * server/services/admin/worker-task-events.ts's listWorkerTaskEvents: that
 * service normalizes `createdAt` to an ISO string for the REST endpoint,
 * while this MCP tool's characterization test pins the original inline
 * query's raw row shape (createdAt stays a Date) — reusing the REST
 * service's normalized shape here would silently change this tool's output.
 */
export async function queryTaskEvents(
  filters: WorkerTaskEventFilters,
  page: number,
  pageSize: number,
) {
  return workerTaskEventRepo.listPaged(filters, page, pageSize);
}
