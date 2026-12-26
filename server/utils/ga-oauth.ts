import {
  createSignedOAuthState,
  getGoogleOAuthClient,
  verifySignedOAuthState,
} from "#server/utils/google-oauth";
import type { OAuthLocale } from "~~/shared/utils/oauth-locale";

const APP_URL = process.env.BETTER_AUTH_URL ?? "http://localhost:9999";
const REDIRECT_URI = `${APP_URL}/api/analytics/oauth-callback`;

/** OAuth client bound to the Google Analytics consent's own redirect URI. */
export async function getGaOAuthClient() {
  return getGoogleOAuthClient(REDIRECT_URI);
}

export function createGaOAuthState(
  projectCuid: string,
  options: {
    returnTo?: "settings-integrations";
    locale?: OAuthLocale;
    nonce?: string;
  } = {},
): string {
  return createSignedOAuthState(projectCuid, {
    returnTo: options.returnTo,
    locale: options.locale,
    nonce: options.nonce,
    purpose: "analytics",
  });
}

export function verifyGaOAuthState(state: string): {
  projectCuid: string;
  returnTo?: "settings-integrations";
} {
  const verified = verifySignedOAuthState(state);
  // A Search Console state must never complete an analytics connection.
  if (verified.purpose !== "analytics") {
    throw new Error("State was issued for another connection");
  }
  return {
    projectCuid: verified.projectCuid,
    returnTo:
      verified.returnTo === "settings-integrations"
        ? "settings-integrations"
        : undefined,
  };
}
