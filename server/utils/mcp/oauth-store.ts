// Adapter re-export (sub-project 5, workers-onto-service-layer):
// server/utils/mcp/** is an adapter layer by this codebase's architecture
// even though it lives under `utils`, so it may not import a repository
// directly — the actual implementation (which does call
// server/repositories/mcp-oauth.repo.ts) now lives in
// server/services/mcp/oauth-store.ts. Re-exported here, unchanged, so every
// existing `from "#server/utils/mcp/oauth-store"` import keeps working.
export { createPostgresMcpOAuthStore } from "#server/services/mcp/oauth-store";
