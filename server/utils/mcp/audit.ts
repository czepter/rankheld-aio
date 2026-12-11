import { scrubApiKeys } from "#server/infra/logger";

import { hashToken } from "./crypto";

export type McpToolInvocationAudit = {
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

export type McpToolInvocationAuditRepository = {
  insertToolInvocationAudit(input: McpToolInvocationAudit): Promise<void>;
};

type BuildAuditInput = Omit<
  McpToolInvocationAudit,
  "inputHash" | "outputSummary"
> & {
  input: unknown;
  output?: unknown;
};

export function stableJson(value: unknown) {
  return JSON.stringify(value, (_key, item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return item;

    return Object.fromEntries(
      Object.entries(item as Record<string, unknown>).sort(([left], [right]) =>
        left.localeCompare(right),
      ),
    );
  });
}

export function summarizeOutput(output: unknown) {
  if (output === undefined) return "";
  // Before the cut, which could otherwise leave part of a key unrecognised.
  const summary = scrubApiKeys(stableJson(output) ?? "");
  return summary.length > 240 ? `${summary.slice(0, 237)}...` : summary;
}

export function buildMcpToolInvocationAudit(
  input: BuildAuditInput,
): McpToolInvocationAudit {
  return {
    userId: input.userId,
    clientId: input.clientId,
    toolName: input.toolName,
    projectId: input.projectId,
    requestId: input.requestId,
    scopes: input.scopes,
    status: input.status,
    durationMs: input.durationMs,
    inputHash: hashToken(stableJson(input.input) ?? ""),
    outputSummary: summarizeOutput(input.output),
    errorMessage: input.errorMessage && scrubApiKeys(input.errorMessage),
  };
}

export async function recordMcpToolInvocation(
  audit: McpToolInvocationAudit,
  repository: McpToolInvocationAuditRepository,
) {
  await repository.insertToolInvocationAudit(audit);
}

// Adapter re-export (sub-project 5, workers-onto-service-layer):
// server/utils/mcp/** is an adapter layer by this codebase's architecture,
// so it may not import a repository directly — the actual implementation
// (which does call server/repositories/mcp-audit.repo.ts) now lives in
// server/services/mcp/audit.ts. Re-exported here, unchanged, so every
// existing `from "#server/utils/mcp/audit"` import keeps working.
export { createPostgresMcpAuditRepository } from "#server/services/mcp/audit";
