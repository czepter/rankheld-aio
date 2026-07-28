import * as mcpAuditRepo from "#server/repositories/mcp-audit.repo";

import type {
  McpToolInvocationAudit,
  McpToolInvocationAuditRepository,
} from "#server/utils/mcp/audit";

/**
 * Service-layer implementation of McpToolInvocationAuditRepository,
 * delegating persistence to server/repositories/mcp-audit.repo.ts
 * (sub-project 5, workers-onto-service-layer). server/utils/mcp/audit.ts (an
 * adapter by this codebase's architecture) now re-exports
 * `createPostgresMcpAuditRepository` from here — adapters may not import
 * repositories directly. Unchanged in behavior: only stores the pre-hashed/
 * pre-summarized fields the caller built via buildMcpToolInvocationAudit,
 * never a raw input/output payload or a token value.
 */
export function createPostgresMcpAuditRepository(): McpToolInvocationAuditRepository {
  return {
    async insertToolInvocationAudit(input: McpToolInvocationAudit) {
      await mcpAuditRepo.insertToolInvocation({
        userId: input.userId,
        clientId: input.clientId,
        toolName: input.toolName,
        projectId: input.projectId,
        requestId: input.requestId,
        scopes: input.scopes,
        status: input.status,
        durationMs: input.durationMs,
        inputHash: input.inputHash,
        outputSummary: input.outputSummary,
        errorMessage: input.errorMessage,
      });
    },
  };
}
