/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#server/services/admin/mcp-serp-coverage", () => ({
  diagnoseSerpCoverageForMcp: vi.fn(),
}));

import { adminDiagnoseSerpCoverageDef } from "../serp-coverage";
import { diagnoseSerpCoverageForMcp } from "#server/services/admin/mcp-serp-coverage";

const ctx = {
  principal: { kind: "admin", subject: "admin" } as const,
  sessionId: "s",
  requestId: "r",
  secret: "x",
  nowMs: () => Date.parse("2026-09-26T07:00:00Z"),
};

describe("admin_diagnose_serp_coverage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("defaults to the last 30 days ending today", async () => {
    await adminDiagnoseSerpCoverageDef.run({
      input: { project_cuid: "p1" },
      ctx,
    });

    expect(diagnoseSerpCoverageForMcp).toHaveBeenCalledWith({
      projectCuid: "p1",
      startDate: "2026-08-28",
      endDate: "2026-09-26",
      keyword: undefined,
    });
  });

  it("forwards an explicit range and keyword", async () => {
    await adminDiagnoseSerpCoverageDef.run({
      input: {
        project_cuid: "p1",
        start_date: "2026-09-01",
        end_date: "2026-09-10",
        keyword: "hochzeitsfotograf jena",
      },
      ctx,
    });

    expect(diagnoseSerpCoverageForMcp).toHaveBeenCalledWith({
      projectCuid: "p1",
      startDate: "2026-09-01",
      endDate: "2026-09-10",
      keyword: "hochzeitsfotograf jena",
    });
  });

  it("rejects an inverted or oversized range without querying", async () => {
    for (const [start_date, end_date] of [
      ["2026-09-10", "2026-09-01"],
      ["2026-01-01", "2026-09-01"],
    ]) {
      const result = await adminDiagnoseSerpCoverageDef.run({
        input: { project_cuid: "p1", start_date, end_date },
        ctx,
      });
      expect(result).toMatchObject({ status: "invalid_range" });
    }
    expect(diagnoseSerpCoverageForMcp).not.toHaveBeenCalled();
  });

  it("is read-only", () => {
    expect(adminDiagnoseSerpCoverageDef.destructive).toBe(false);
  });
});
