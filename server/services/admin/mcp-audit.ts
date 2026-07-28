import * as adminMcpAuditRepo from "#server/repositories/admin-mcp-audit.repo";
import { hashToken } from "#server/utils/mcp/crypto";
import { stableJson, summarizeOutput } from "#server/utils/mcp/audit";

import type {
  AdminMcpAuditInput,
  AdminMcpAuditRepository,
} from "#server/utils/mcp/admin/audit";

/**
 * Service-layer implementation of AdminMcpAuditRepository, delegating
 * persistence to server/repositories/admin-mcp-audit.repo.ts (sub-project 5,
 * workers-onto-service-layer). server/utils/mcp/admin/audit.ts (an adapter
 * by this codebase's architecture) now re-exports
 * `createAdminMcpAuditRepository` from here — adapters may not import
 * repositories directly. Unchanged in behavior: confirmToken is still
 * stripped before hashing, and the raw input/output are still only ever
 * stored as a hash/summary, never verbatim.
 */
export function createAdminMcpAuditRepository(): AdminMcpAuditRepository {
  return {
    async insert(input: AdminMcpAuditInput) {
      // Never persist confirmToken; hash the rest of the input.
      const { confirmToken: _drop, ...safeInput } =
        (input.input as Record<string, unknown>) ?? {};
      await adminMcpAuditRepo.insertInvocation({
        principal: "admin",
        sessionId: input.sessionId,
        toolName: input.toolName,
        requestId: input.requestId,
        inputHash: hashToken(stableJson(safeInput) ?? ""),
        outputSummary: summarizeOutput(input.output),
        status: input.status,
        wasConfirmed: input.wasConfirmed,
        durationMs: input.durationMs ?? null,
        errorMessage: input.errorMessage ?? null,
      });
    },
  };
}
