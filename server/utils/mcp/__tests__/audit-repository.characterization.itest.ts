// Freezes server/utils/mcp/audit.ts's createPostgresMcpAuditRepository()
// exactly (its pure-function siblings buildMcpToolInvocationAudit/
// recordMcpToolInvocation are already covered by audit.test.ts and are
// unaffected by this move). Sub-project 5 moves the insert behind
// server/repositories/mcp-audit.repo.ts; this test is the gate that move
// must reproduce byte-for-byte. Only a hash/summary is ever asserted here,
// never a raw secret.

import { beforeAll, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { mcpToolInvocations } from "#server/db/schema.postgres";
import { makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

describeIntegration("createPostgresMcpAuditRepository characterization", () => {
  let createPostgresMcpAuditRepository: typeof import("#server/utils/mcp/audit").createPostgresMcpAuditRepository;

  beforeAll(async () => {
    ({ createPostgresMcpAuditRepository } =
      await import("#server/utils/mcp/audit"));
  });

  it("inserts exactly the given fields, verbatim, into mcp_tool_invocations", async () => {
    await withCleanDb(async () => {
      const user = await makeUser({ id: "mcp-audit-user-1" });
      const repository = createPostgresMcpAuditRepository();

      await repository.insertToolInvocationAudit({
        userId: user.id,
        clientId: "client-1",
        toolName: "rankheld_list_projects",
        projectId: null,
        requestId: "req-1",
        scopes: ["rankheld:project:read"],
        status: "ok",
        durationMs: 12,
        inputHash: "hash-of-input",
        outputSummary: "summary-of-output",
        errorMessage: null,
      });

      const rows = await db
        .select()
        .from(mcpToolInvocations)
        .where(eq(mcpToolInvocations.requestId, "req-1"));

      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        userId: user.id,
        clientId: "client-1",
        toolName: "rankheld_list_projects",
        projectId: null,
        requestId: "req-1",
        scopes: ["rankheld:project:read"],
        status: "ok",
        durationMs: 12,
        inputHash: "hash-of-input",
        outputSummary: "summary-of-output",
        errorMessage: null,
      });
    });
  });
});
