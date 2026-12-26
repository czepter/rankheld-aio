import crypto from "crypto";

import { deleteCookie, getCookie, setCookie, type H3Event } from "h3";

import {
  OAUTH_STATE_MAX_AGE_MS,
  verifySignedOAuthState,
  type OAuthStatePurpose,
} from "#server/utils/google-oauth";

/**
 * Binds a sign-in's state to the browser that started it. The start puts a
 * random value into the signed state and into an httpOnly cookie; the callback
 * takes the cookie (it is deleted whatever happens) and accepts the state only
 * when both carry the same value. One cookie per connection kind, so a Bing
 * sign-in does not end a Google one running in another tab.
 */

const COOKIE_PATH = "/api";

const cookieName = (purpose: OAuthStatePurpose) => `rh_oauth_${purpose}`;

export function createOAuthNonce(): string {
  return crypto.randomBytes(32).toString("base64url");
}

/** Sent with the redirect to the consent screen; lives as long as the state. */
export function setOAuthNonceCookie(
  event: H3Event,
  purpose: OAuthStatePurpose,
  nonce: string,
): void {
  setCookie(event, cookieName(purpose), nonce, {
    path: COOKIE_PATH,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    // Lax: the return from the consent screen is a top-level GET.
    sameSite: "lax",
    maxAge: OAUTH_STATE_MAX_AGE_MS / 1000,
  });
}

/** Reads the cookie and deletes it, so a value is used at most once. */
export function takeOAuthNonce(
  event: H3Event,
  purpose: OAuthStatePurpose,
): string | undefined {
  const value = getCookie(event, cookieName(purpose));
  if (value !== undefined) {
    deleteCookie(event, cookieName(purpose), { path: COOKIE_PATH });
  }
  return value || undefined;
}

/**
 * Whether a callback may go on with this state: signed, not expired, issued
 * for this connection, and carrying the value of this browser's cookie.
 */
export function oauthStateMatchesNonce(
  state: string,
  purpose: OAuthStatePurpose,
  nonce: string | undefined,
): boolean {
  if (!nonce) return false;
  let expected: string | undefined;
  try {
    const verified = verifySignedOAuthState(state);
    if (verified.purpose !== purpose) return false;
    expected = verified.nonce;
  } catch {
    return false;
  }
  if (!expected) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(nonce, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
