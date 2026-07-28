import * as mcpOauthRepo from "#server/repositories/mcp-oauth.repo";

import type { McpOauthConsentOwnerRow } from "#server/repositories/mcp-oauth.repo";

/**
 * Service layer for server/api/account/mcp/consents/[id].delete.ts
 * (sub-project 5, workers-onto-service-layer). The adapter still does its
 * own ownership check (`consentBelongsToUser`, exported there for its
 * existing unit test) against the row this returns — this function only
 * moves the query itself behind a repository.
 */
export async function findConsentOwnerById(
  id: number,
): Promise<McpOauthConsentOwnerRow | null> {
  return mcpOauthRepo.findConsentOwnerById(id);
}
