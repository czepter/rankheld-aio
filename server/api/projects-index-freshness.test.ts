import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("project list freshness source", () => {
  it("falls back to completed sync jobs and fetched GSC data, not generic sync activity", () => {
    const syncStatus = read("server/utils/project-sync-status.ts");

    expect(syncStatus).toContain("syncJobs");
    expect(syncStatus).toContain("latestSyncJobRows");
    expect(syncStatus).not.toContain("syncEvents");
    expect(syncStatus).not.toContain("latestSyncEventRows");
    expect(syncStatus).toContain("lastFetchedAt");
    expect(syncStatus).toContain("latestSyncAtByProject");
  });

  it("derives project list and MCP freshness from the same service", () => {
    // The project list's freshness lookup lives behind the service layer
    // (server/services/projects/list.ts), with server/api/projects/index.get.ts
    // reduced to a thin session/serialization adapter — see Task 5 of the
    // service-layer refactor. The invariant this test protects (list page and
    // MCP tools read freshness from the same function) still holds; only the
    // file that calls it moved.
    const projectsListService = read("server/services/projects/list.ts");
    const mcpHandlers = read("server/utils/mcp/tools/handlers.ts");

    expect(projectsListService).toContain("getProjectSyncStatuses");
    expect(mcpHandlers).toContain("getProjectSyncStatuses");
    expect(mcpHandlers).toContain("getProjectSyncStatus");
  });

  it("bounds the gsc_daily freshness scan to avoid unbounded chunk scans", () => {
    const syncStatus = read("server/utils/project-sync-status.ts");

    expect(syncStatus).toContain("subtractDaysIso");
    expect(syncStatus).toContain("gte(gscDaily.date, cutoff)");
  });

  it("persists successful incremental sync timestamps on the project property", () => {
    const incremental = read("server/workers/processors/gsc-incremental.ts");

    expect(incremental).toContain("lastSyncAt: syncCompletedAt");
    expect(incremental).toContain('lastSyncStatus: "completed"');
  });

  it("persists successful backfill sync timestamps on the project property", () => {
    const backfill = read("server/workers/processors/gsc-backfill.ts");

    expect(backfill).toContain("lastSyncAt: syncCompletedAt");
    expect(backfill).toContain('lastSyncStatus: "completed"');
  });
});
