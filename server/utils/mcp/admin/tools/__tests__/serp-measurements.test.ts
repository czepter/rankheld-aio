/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#server/services/admin/mcp-serp-measurements", () => ({
  inspectSerpMeasurementsForMcp: vi.fn(async () => ({ measurements: [] })),
  diagnoseSerpChangeForMcp: vi.fn(async () => ({ verdict: "stable" })),
  serpHealthForMcp: vi.fn(async () => ({ days: [] })),
}));

import {
  adminDiagnoseSerpChangeDef,
  adminInspectSerpMeasurementsDef,
  adminSerpHealthDef,
} from "../serp-measurements";
import {
  diagnoseSerpChangeForMcp,
  inspectSerpMeasurementsForMcp,
  serpHealthForMcp,
} from "#server/services/admin/mcp-serp-measurements";

const ctx = {
  principal: { kind: "admin", subject: "admin" } as const,
  sessionId: "s",
  requestId: "r",
  secret: "x",
  nowMs: () => Date.parse("2026-10-07T07:00:00Z"),
};

beforeEach(() => vi.clearAllMocks());

describe("admin_inspect_serp_measurements", () => {
  it("maps the snake_case input and defaults the limit to 100", async () => {
    const input = adminInspectSerpMeasurementsDef.inputSchema.parse({
      project_cuid: "p1",
      serp_keyword_id: 7,
      from: "2026-10-01",
      to: "2026-10-07",
      status: ["partial", "failed"],
    });
    await adminInspectSerpMeasurementsDef.run({ input, ctx });

    expect(inspectSerpMeasurementsForMcp).toHaveBeenCalledWith({
      projectCuid: "p1",
      serpKeywordId: 7,
      from: "2026-10-01",
      to: "2026-10-07",
      statuses: ["partial", "failed"],
      limit: 100,
    });
  });

  it("only accepts the four measurement statuses as a filter", () => {
    expect(
      adminInspectSerpMeasurementsDef.inputSchema.safeParse({
        project_cuid: "p1",
        from: "2026-10-01",
        to: "2026-10-07",
        status: ["unknown_legacy"],
      }).success,
    ).toBe(false);
  });

  it("rejects an inverted or oversized range without querying", async () => {
    for (const [from, to] of [
      ["2026-10-07", "2026-10-01"],
      ["2026-01-01", "2026-10-07"],
    ]) {
      const result = await adminInspectSerpMeasurementsDef.run({
        input: adminInspectSerpMeasurementsDef.inputSchema.parse({
          project_cuid: "p1",
          from,
          to,
        }),
        ctx,
      });
      expect(result).toMatchObject({ status: "invalid_range" });
    }
    expect(inspectSerpMeasurementsForMcp).not.toHaveBeenCalled();
  });
});

describe("admin_diagnose_serp_change", () => {
  it("forwards the unit and window", async () => {
    await adminDiagnoseSerpChangeDef.run({
      input: adminDiagnoseSerpChangeDef.inputSchema.parse({
        project_cuid: "p1",
        serp_keyword_id: 3,
        from: "2026-09-20",
        to: "2026-10-07",
      }),
      ctx,
    });
    expect(diagnoseSerpChangeForMcp).toHaveBeenCalledWith({
      projectCuid: "p1",
      serpKeywordId: 3,
      from: "2026-09-20",
      to: "2026-10-07",
    });
  });

  it("requires a keyword unit", () => {
    expect(
      adminDiagnoseSerpChangeDef.inputSchema.safeParse({
        project_cuid: "p1",
        from: "2026-09-20",
        to: "2026-10-07",
      }).success,
    ).toBe(false);
  });
});

describe("admin_serp_health", () => {
  it("forwards the project window", async () => {
    await adminSerpHealthDef.run({
      input: adminSerpHealthDef.inputSchema.parse({
        project_cuid: "p1",
        from: "2026-10-01",
        to: "2026-10-07",
      }),
      ctx,
    });
    expect(serpHealthForMcp).toHaveBeenCalledWith({
      projectCuid: "p1",
      from: "2026-10-01",
      to: "2026-10-07",
    });
  });

  it("all three tools are read-only", () => {
    for (const def of [
      adminInspectSerpMeasurementsDef,
      adminDiagnoseSerpChangeDef,
      adminSerpHealthDef,
    ]) {
      expect(def.destructive).toBe(false);
    }
  });
});
