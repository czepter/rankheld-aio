import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("project list freshness source", () => {
  it("falls back to completed sync jobs and fetched GSC data, not generic sync activity", () => {
    const syncStatus = read("server/services/projects/sync-status.ts");
    const syncJobRepo = read("server/repositories/sync-job.repo.ts");
    const gscDailyRepo = read("server/repositories/gsc-daily.repo.ts");

    expect(syncStatus).toContain("syncJobRepo");
    expect(syncStatus).toContain("latestSyncJobRows");
    expect(syncStatus).not.toContain("syncEvents");
    expect(syncJobRepo).not.toContain("syncEvents");
    expect(gscDailyRepo).not.toContain("syncEvents");
    expect(gscDailyRepo).toContain("lastFetchedAt");
    expect(syncStatus).toContain("latestSyncAtByProject");
  });

  it("derives project list and MCP freshness from the same service", () => {
    // The project list's freshness lookup lives behind the service layer
    // (server/services/projects/list.ts), with server/api/projects/index.get.ts
    // reduced to a thin session/serialization adapter — see Task 5 of the
    // service-layer refactor. The MCP adapter (server/utils/mcp/tools/handlers.ts)
    // no longer calls getProjectSyncStatus(es) itself either — it was pulled
    // out of the adapter and into server/services/projects/list.ts and
    // server/services/projects/context.ts, per the adapters-must-not-contain-
    // business-logic rule. The invariant this test protects (list page and
    // MCP tools read freshness from the same underlying service functions)
    // still holds; it is just proven one layer down now.
    const projectsListService = read("server/services/projects/list.ts");
    const projectContextService = read("server/services/projects/context.ts");
    const mcpHandlers = read("server/utils/mcp/tools/handlers.ts");

    expect(projectsListService).toContain("getProjectSyncStatuses");
    expect(projectsListService).toContain("listProjectsPageForUser");
    expect(projectContextService).toContain("getProjectSyncStatus");
    expect(mcpHandlers).toContain("listProjectsPageForUser");
    expect(mcpHandlers).toContain("getProjectContext");
  });

  it("bounds the gsc_daily freshness scan to avoid unbounded chunk scans", () => {
    const syncStatus = read("server/services/projects/sync-status.ts");
    const gscDailyRepo = read("server/repositories/gsc-daily.repo.ts");

    expect(syncStatus).toContain("subtractDaysIso");
    expect(gscDailyRepo).toContain("gte(gscDaily.date, sinceIsoDate)");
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
