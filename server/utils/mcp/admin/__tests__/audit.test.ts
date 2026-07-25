/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const insertValues = vi.fn().mockResolvedValue(undefined);
vi.mock("#server/db", () => ({
  db: { insert: () => ({ values: insertValues }) },
}));

import { createAdminMcpAuditRepository } from "../audit";

describe("admin mcp audit repository", () => {
  beforeEach(() => insertValues.mockClear());

  it("hashes input, summarizes output, and never stores raw secrets", async () => {
    const repo = createAdminMcpAuditRepository();
    await repo.insert({
      sessionId: "sess-1",
      toolName: "admin_trigger_schedule",
      requestId: "req-1",
      input: { scheduleId: "daily-serp-tracking", confirmToken: "SECRET" },
      output: { queued: 3, skipped: 0 },
      status: "ok",
      wasConfirmed: true,
      durationMs: 12,
      errorMessage: null,
    });

    expect(insertValues).toHaveBeenCalledTimes(1);
    const row = insertValues.mock.calls[0][0];
    expect(row.principal).toBe("admin");
    expect(row.toolName).toBe("admin_trigger_schedule");
    expect(row.status).toBe("ok");
    expect(row.wasConfirmed).toBe(true);
    // input stored only as a hash, never raw
    expect(typeof row.inputHash).toBe("string");
    expect(JSON.stringify(row)).not.toContain("SECRET");
    // output stored only as a truncated summary
    expect(row.outputSummary).toContain("queued");
  });
});
