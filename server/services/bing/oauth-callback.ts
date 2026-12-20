import { createId } from "@paralleldrive/cuid2";

import * as bingConnectionRepo from "#server/repositories/bing-connection.repo";
import { BingClientError } from "#server/services/bing/errors";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  verifyBingOAuthState,
  type BingReturnTo,
} from "#server/utils/bing-oauth";
import { encryptToken } from "#server/utils/google-oauth";

import { assertBingConfigured } from "./config";
import { BING_OAUTH_SCOPE } from "./oauth-start";
import { exchangeCode } from "./token";

export type BingOauthCallbackResult =
  | {
      kind: "missing-refresh-token";
      projectCuid: string;
      returnTo?: BingReturnTo;
    }
  | {
      kind: "connected";
      projectCuid: string;
      connectionId: number;
      returnTo?: BingReturnTo;
    };

/**
 * Completes the consent: verifies the signed state, exchanges the code and
 * stores the tokens encrypted. The result carries ids and flow flags only,
 * never a token.
 */
export async function completeBingOauth(
  userId: string,
  state: string,
  code: string,
  userEmail: string,
): Promise<BingOauthCallbackResult> {
  assertBingConfigured();

  let verified: ReturnType<typeof verifyBingOAuthState>;
  try {
    verified = verifyBingOAuthState(state);
  } catch {
    throw new ServiceError(400, "Invalid OAuth state");
  }
  const { projectCuid, returnTo } = verified;
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "google.connect",
  );

  let tokens: Awaited<ReturnType<typeof exchangeCode>>;
  try {
    tokens = await exchangeCode(code);
  } catch (error) {
    if (error instanceof BingClientError) {
      throw error.code === "AUTH_ERROR"
        ? new ServiceError(400, "Bing rejected the authorization code")
        : new ServiceError(502, "Bing could not be reached");
    }
    throw error;
  }

  if (!tokens.accessToken || !tokens.refreshToken) {
    return {
      kind: "missing-refresh-token",
      projectCuid: project.cuid,
      returnTo,
    };
  }

  const scopes = (tokens.scope ?? "").split(/[\s,]+/).filter(Boolean);
  const connection = await bingConnectionRepo.insert({
    cuid: createId(),
    userId,
    accountEmail: userEmail,
    accessTokenEncrypted: await encryptToken(tokens.accessToken),
    refreshTokenEncrypted: await encryptToken(tokens.refreshToken),
    // The granted scopes when Bing reports them, else what was requested.
    scopes: scopes.length > 0 ? scopes : [BING_OAUTH_SCOPE],
    expiresAt: new Date(Date.now() + tokens.expiresInSeconds * 1000),
  });
  if (!connection)
    throw new ServiceError(500, "Failed to save Bing connection");

  return {
    kind: "connected",
    projectCuid: project.cuid,
    connectionId: connection.id,
    returnTo,
  };
}
