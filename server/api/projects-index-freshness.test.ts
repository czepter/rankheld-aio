import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("project list freshness source", () => {
  it("falls back to persisted sync activity and fetched GSC data when project properties have no last sync timestamp", () => {
    const projectsApi = read("server/api/projects/index.get.ts");

    expect(projectsApi).toContain("syncJobs");
    expect(projectsApi).toContain("latestSyncJobRows");
    expect(projectsApi).toContain("syncEvents");
    expect(projectsApi).toContain("latestSyncEventRows");
    expect(projectsApi).toContain("lastFetchedAt");
    expect(projectsApi).toContain("lastSyncAtByProject");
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
