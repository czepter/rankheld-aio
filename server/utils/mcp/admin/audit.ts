export type AdminMcpAuditStatus =
  "ok" | "error" | "dry_run" | "confirm_rejected";

export type AdminMcpAuditInput = {
  sessionId: string | null;
  toolName: string;
  requestId: string;
  input: unknown;
  output?: unknown;
  status: AdminMcpAuditStatus;
  wasConfirmed: boolean;
  durationMs?: number | null;
  errorMessage?: string | null;
};

export type AdminMcpAuditRepository = {
  insert(input: AdminMcpAuditInput): Promise<void>;
};

// Adapter re-export (sub-project 5, workers-onto-service-layer):
// server/utils/mcp/** is an adapter layer by this codebase's architecture,
// so it may not import a repository directly — the actual implementation
// (which does call server/repositories/admin-mcp-audit.repo.ts) now lives in
// server/services/admin/mcp-audit.ts. Re-exported here, unchanged, so every
// existing `from "#server/utils/mcp/admin/audit"` import keeps working.
export { createAdminMcpAuditRepository } from "#server/services/admin/mcp-audit";
