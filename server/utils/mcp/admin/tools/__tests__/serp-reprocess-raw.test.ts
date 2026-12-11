/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { describe, expect, it, vi } from "vitest";

const { batchMock } = vi.hoisted(() => ({ batchMock: vi.fn() }));
vi.mock("#server/services/serp/reprocess", () => ({
  reprocessRawBatch: batchMock,
}));

import { adminReprocessSerpRawDef } from "../serp-reprocess-raw";

const schema = adminReprocessSerpRawDef.inputSchema;

describe("admin_reprocess_serp_raw", () => {
  it("is destructive and a dry run unless told otherwise", () => {
    expect(adminReprocessSerpRawDef.destructive).toBe(true);
    expect(schema.parse({})).toEqual({ dryRun: true, limit: 200 });
  });

  it("rejects an unbounded batch, a bad date and a bad cursor", () => {
    expect(schema.safeParse({ limit: 1001 }).success).toBe(false);
    expect(schema.safeParse({ limit: 0 }).success).toBe(false);
    expect(schema.safeParse({ since: "2026-13-01" }).success).toBe(false);
    expect(schema.safeParse({ cursor: "12" }).success).toBe(false);
  });

  it("forwards the batch options without the confirm token", async () => {
    batchMock.mockResolvedValue({ processed: 0 });
    const input = schema.parse({
      dryRun: false,
      since: "2026-08-01",
      limit: 500,
      cursor: "42:2026-09-01",
      confirmToken: "token",
    });

    await adminReprocessSerpRawDef.run({
      input,
      ctx: {
        principal: { kind: "admin", subject: "admin" },
        sessionId: "s",
        requestId: "r",
        secret: "x",
        nowMs: () => 0,
      },
    });

    expect(batchMock).toHaveBeenCalledWith({
      dryRun: false,
      since: "2026-08-01",
      limit: 500,
      cursor: "42:2026-09-01",
    });
  });
});
