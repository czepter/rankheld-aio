import { db } from "#server/db";
import { mcpToolInvocations } from "#server/db/schema.postgres";

export type McpToolInvocationInsert = {
  userId: string;
  clientId: string;
  toolName: string;
  projectId?: number | null;
  requestId: string;
  scopes: string[];
  status: string;
  durationMs?: number | null;
  inputHash: string;
  outputSummary: string;
  errorMessage?: string | null;
};

/**
 * Moved verbatim out of server/utils/mcp/audit.ts's
 * `createPostgresMcpAuditRepository().insertToolInvocationAudit` (sub-project
 * 5, workers-onto-service-layer). Only stores the pre-hashed/pre-summarized
 * fields the caller built via buildMcpToolInvocationAudit — never a raw
 * input/output payload, and never a token value.
 */
export async function insertToolInvocation(
  input: McpToolInvocationInsert,
): Promise<void> {
  await db.insert(mcpToolInvocations).values({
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
}
