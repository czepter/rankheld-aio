import { hasUsableTokenEncryptionKey } from "#server/infra/token-encryption-key";
import {
  createSignedOAuthState,
  verifySignedOAuthState,
} from "#server/utils/google-oauth";
import type { OAuthLocale } from "~~/shared/utils/oauth-locale";

/**
 * The parts of the Bing Webmaster OAuth flow that live outside the service
 * layer: the redirect URI, the signed state and the configuration check. The
 * state format and the token encryption are shared with the Google consents
 * (see google-oauth.ts); only the purpose differs, so a Bing state can never
 * complete a Search Console or Analytics connection and the other way round.
 */

export type BingReturnTo = "settings-bing";

export function getBingRedirectUri(): string {
  const appUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:9999";
  return `${appUrl}/api/bing/oauth-callback`;
}

export function createBingOAuthState(
  projectCuid: string,
  options: {
    returnTo?: BingReturnTo;
    locale?: OAuthLocale;
    nonce?: string;
  } = {},
): string {
  return createSignedOAuthState(projectCuid, {
    returnTo: options.returnTo,
    locale: options.locale,
    nonce: options.nonce,
    purpose: "bing",
  });
}

export function verifyBingOAuthState(state: string): {
  projectCuid: string;
  returnTo?: BingReturnTo;
} {
  const verified = verifySignedOAuthState(state);
  // A Search Console or Analytics state must never complete a Bing connection.
  if (verified.purpose !== "bing") {
    throw new Error("State was issued for another connection");
  }
  return {
    projectCuid: verified.projectCuid,
    returnTo:
      verified.returnTo === "settings-bing" ? "settings-bing" : undefined,
  };
}

/** The OAuth client plus the shared state secret and token encryption key. */
export function isBingOAuthConfigured(): boolean {
  return Boolean(
    process.env.BING_CLIENT_ID &&
    process.env.BING_CLIENT_SECRET &&
    process.env.OAUTH_STATE_SECRET &&
    hasUsableTokenEncryptionKey(),
  );
}
