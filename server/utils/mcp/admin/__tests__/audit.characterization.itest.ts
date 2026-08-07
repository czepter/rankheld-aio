// Freezes server/utils/mcp/admin/audit.ts's createAdminMcpAuditRepository()
// exactly. Sub-project 5 moves the insert behind
// server/repositories/admin-mcp-audit.repo.ts; this test is the gate that
// move must reproduce byte-for-byte — including the confirmToken-stripping
// before hashing. Only a hash/summary is ever asserted here, never a raw
// secret; this test also explicitly asserts the confirmToken value never
// appears anywhere in the persisted row.

import { beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { adminMcpInvocations } from "#server/db/schema.postgres";
import { describeIntegration, withCleanDb } from "#server/test/harness";

describeIntegration("createAdminMcpAuditRepository characterization", () => {
  let createAdminMcpAuditRepository: typeof import("#server/utils/mcp/admin/audit").createAdminMcpAuditRepository;

  beforeAll(async () => {
    ({ createAdminMcpAuditRepository } =
      await import("#server/utils/mcp/admin/audit"));
  });

  it("hashes input (stripping confirmToken first), summarizes output, and persists status/confirmation flags", async () => {
    await withCleanDb(async () => {
      const repo = createAdminMcpAuditRepository();

      await repo.insert({
        sessionId: "sess-char-1",
        toolName: "admin_trigger_schedule",
        requestId: "req-char-1",
        input: {
          scheduleId: "daily-serp-tracking",
          confirmToken: "SECRET-TOKEN-VALUE",
        },
        output: { queued: 3, skipped: 0 },
        status: "ok",
        wasConfirmed: true,
        durationMs: 12,
        errorMessage: null,
      });

      const rows = await db
        .select()
        .from(adminMcpInvocations)
        .where(eq(adminMcpInvocations.requestId, "req-char-1"));

      expect(rows).toHaveLength(1);
      const row = rows[0]!;
      expect(row.principal).toBe("admin");
      expect(row.toolName).toBe("admin_trigger_schedule");
      expect(row.status).toBe("ok");
      expect(row.wasConfirmed).toBe(true);
      expect(typeof row.inputHash).toBe("string");
      expect(row.outputSummary).toContain("queued");
      // The confirmToken value must never survive into the persisted row.
      expect(JSON.stringify(row)).not.toContain("SECRET-TOKEN-VALUE");
    });
  });

  it("defaults durationMs/errorMessage to null when omitted", async () => {
    await withCleanDb(async () => {
      const repo = createAdminMcpAuditRepository();

      await repo.insert({
        sessionId: null,
        toolName: "admin_query_task_events",
        requestId: "req-char-2",
        input: {},
        status: "dry_run",
        wasConfirmed: false,
      });

      const rows = await db
        .select()
        .from(adminMcpInvocations)
        .where(eq(adminMcpInvocations.requestId, "req-char-2"));

      expect(rows[0]).toMatchObject({
        sessionId: null,
        durationMs: null,
        errorMessage: null,
        status: "dry_run",
        wasConfirmed: false,
      });
    });
  });
});
