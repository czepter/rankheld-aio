import { createId } from "@paralleldrive/cuid2";

import * as gscConnectionRepo from "#server/repositories/gsc-connection.repo";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  encryptToken,
  getOAuthClient,
  verifyOAuthState,
} from "#server/utils/gsc-oauth";

export type GscOauthCallbackResult =
  | {
      kind: "missing-refresh-token";
      projectCuid: string;
      returnTo?: "settings-syncs";
    }
  | {
      kind: "connected";
      projectCuid: string;
      connectionId: number;
      onboarding: boolean;
      returnTo?: "settings-syncs";
    };

/**
 * Moved from server/api/gsc/oauth-callback.get.ts (sub-project 5,
 * workers-onto-service-layer). Preserves the exact token lifecycle: the
 * OAuth code is exchanged for tokens via the same `getOAuthClient()` +
 * `getToken`/`setCredentials` calls, both `access_token` and
 * `refresh_token` are still required (else the "missing-refresh-token"
 * branch, unchanged), and both are still encrypted with `encryptToken`
 * before being persisted — same calls, same order, same columns
 * (`accessTokenEncrypted`/`refreshTokenEncrypted`/`scopes`/`expiresAt`).
 *
 * Never logs, returns, or otherwise surfaces a raw token value — the result
 * type carries only `connectionId`, `projectCuid` and flow flags.
 */
export async function completeGscOauth(
  userId: string,
  state: string,
  code: string,
  userEmail: string,
): Promise<GscOauthCallbackResult> {
  const { projectCuid, onboarding, returnTo } = verifyOAuthState(state);
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "google.connect",
  );

  const oauthClient = await getOAuthClient();
  const { tokens } = await oauthClient.getToken(code);
  oauthClient.setCredentials(tokens);

  if (!tokens.access_token || !tokens.refresh_token) {
    return {
      kind: "missing-refresh-token",
      projectCuid: project.cuid,
      returnTo,
    };
  }

  const connection = await gscConnectionRepo.insert({
    cuid: createId(),
    userId,
    googleAccountEmail: userEmail,
    accessTokenEncrypted: await encryptToken(tokens.access_token),
    refreshTokenEncrypted: await encryptToken(tokens.refresh_token),
    scopes: (tokens.scope ?? "").split(/\s+/).filter(Boolean),
    expiresAt: new Date(tokens.expiry_date ?? Date.now() + 3600_000),
  });

  if (!connection) {
    throw new ServiceError(500, "Failed to save GSC connection");
  }

  return {
    kind: "connected",
    projectCuid: project.cuid,
    connectionId: connection.id,
    onboarding,
    returnTo,
  };
}
