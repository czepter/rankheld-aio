import {
  createSignedOAuthState,
  decryptToken,
  encryptToken,
  getGoogleOAuthClient,
  verifySignedOAuthState,
} from "#server/utils/google-oauth";
import type { OAuthLocale } from "~~/shared/utils/oauth-locale";

const APP_URL = process.env.BETTER_AUTH_URL ?? "http://localhost:9999";
const REDIRECT_URI = `${APP_URL}/api/gsc/oauth-callback`;

// The token helpers and the signed state live in google-oauth.ts, shared with
// the Google Analytics consent; this file binds the Search Console redirect.
export { decryptToken, encryptToken };

export async function getOAuthClient() {
  return getGoogleOAuthClient(REDIRECT_URI);
}

export function createOAuthState(
  projectCuid: string,
  options: {
    onboarding?: boolean;
    returnTo?: "settings-syncs";
    locale?: OAuthLocale;
    nonce?: string;
  } = {},
): string {
  return createSignedOAuthState(projectCuid, options);
}

export function verifyOAuthState(state: string): {
  projectCuid: string;
  onboarding: boolean;
  returnTo?: "settings-syncs";
} {
  const verified = verifySignedOAuthState(state);
  // An analytics state must never complete a Search Console connection.
  if (verified.purpose !== "gsc") {
    throw new Error("State was issued for another connection");
  }
  return {
    projectCuid: verified.projectCuid,
    onboarding: verified.onboarding,
    returnTo:
      verified.returnTo === "settings-syncs" ? "settings-syncs" : undefined,
  };
}
