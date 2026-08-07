/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";

// Persistence moved behind server/repositories/admin-mcp-audit.repo.ts
// (sub-project 5, workers-onto-service-layer) — mock the repository's
// insert rather than #server/db directly; the guarantee under test
// (confirmToken never survives into the persisted row) now lives one layer
// down, at the repo boundary.
vi.mock("#server/repositories/admin-mcp-audit.repo", () => ({
  insertInvocation: vi.fn(),
}));

import { createAdminMcpAuditRepository } from "../audit";

describe("admin mcp audit repository", () => {
  beforeEach(async () => {
    const { insertInvocation } =
      (await import("#server/repositories/admin-mcp-audit.repo")) as unknown as {
        insertInvocation: ReturnType<typeof vi.fn>;
      };
    insertInvocation.mockClear().mockResolvedValue(undefined);
  });

  it("hashes input, summarizes output, and never stores raw secrets", async () => {
    const { insertInvocation } =
      (await import("#server/repositories/admin-mcp-audit.repo")) as unknown as {
        insertInvocation: ReturnType<typeof vi.fn>;
      };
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

    expect(insertInvocation).toHaveBeenCalledTimes(1);
    const row = insertInvocation.mock.calls[0]![0];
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

  // Not covered before this move: server/repositories/admin-mcp-audit.repo.ts
  // owns the actual insert now; its contract (row lands verbatim in
  // admin_mcp_invocations, defaults apply) is covered by
  // server/utils/mcp/admin/__tests__/audit.characterization.itest.ts.
});
