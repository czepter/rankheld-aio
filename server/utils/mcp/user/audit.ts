import type { AdminMcpAuditRepository } from "#server/utils/mcp/admin/audit";
import type { Principal } from "#server/utils/mcp/sdk/principal";
import {
  buildMcpToolInvocationAudit,
  recordMcpToolInvocation,
  createPostgresMcpAuditRepository,
} from "#server/utils/mcp/audit";

export function createUserMcpAuditRepository(
  principal: Extract<Principal, { kind: "user" }>,
): AdminMcpAuditRepository {
  const repo = createPostgresMcpAuditRepository();
  return {
    async insert(input) {
      await recordMcpToolInvocation(
        buildMcpToolInvocationAudit({
          userId: principal.userId,
          clientId: principal.clientId,
          toolName: input.toolName,
          requestId: input.requestId,
          scopes: principal.scopes,
          status: input.status, // "ok" | "error" | "dry_run" | "confirm_rejected"
          durationMs: input.durationMs ?? null,
          input: input.input,
          output: input.output,
          errorMessage: input.errorMessage ?? null,
        }),
        repo,
      ).catch(() => {});
    },
  };
}
