import crypto from "crypto";

import {
  parseOAuthLocale,
  type OAuthLocale,
} from "~~/shared/utils/oauth-locale";

/**
 * The parts of the Google OAuth flow that Search Console and Google Analytics
 * share: the client, the signed state and the token encryption. Moved here from
 * server/utils/gsc-oauth.ts without changing the formats, so every stored token
 * and every in-flight state keeps working. gsc-oauth.ts and ga-oauth.ts bind
 * the redirect URI of their own consent.
 */

export type OAuthStatePurpose = "gsc" | "analytics" | "bing";
export type OAuthReturnTo =
  "settings-syncs" | "settings-integrations" | "settings-bing";

export type OAuthStateOptions = {
  onboarding?: boolean;
  returnTo?: OAuthReturnTo;
  /** Absent means Search Console; an analytics or Bing state is refused there. */
  purpose?: OAuthStatePurpose;
  /** The language the user started in; absent means German (RANKH-126). */
  locale?: OAuthLocale;
};

export type VerifiedOAuthState = {
  projectCuid: string;
  onboarding: boolean;
  returnTo?: OAuthReturnTo;
  purpose: OAuthStatePurpose;
  /** Undefined for a state issued before RANKH-126 or with no language. */
  locale?: OAuthLocale;
};

let googleAuthPromise:
  Promise<typeof import("google-auth-library")> | undefined;

export async function getGoogleOAuthClient(redirectUri: string) {
  googleAuthPromise ??= import("google-auth-library");
  const { OAuth2Client } = await googleAuthPromise;
  return new OAuth2Client(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    redirectUri,
  );
}

export function createSignedOAuthState(
  projectCuid: string,
  options: OAuthStateOptions = {},
): string {
  const secret = process.env.OAUTH_STATE_SECRET || "";
  if (!secret) throw new Error("OAUTH_STATE_SECRET not configured");

  const iat = Date.now();
  const payload = {
    projectCuid,
    iat,
    onboarding: options.onboarding === true,
    returnTo: options.returnTo,
    purpose: options.purpose,
    locale: parseOAuthLocale(options.locale),
  };
  const payloadJson = JSON.stringify(payload);
  const payloadB64 = Buffer.from(payloadJson).toString("base64");

  // Sign the payload with HMAC-SHA256
  const hmac = crypto.createHmac("sha256", secret);
  hmac.update(payloadB64);
  const signature = hmac.digest("hex");

  // Return payload.signature for validation on callback
  return `${payloadB64}.${signature}`;
}

export function verifySignedOAuthState(state: string): VerifiedOAuthState {
  const secret = process.env.OAUTH_STATE_SECRET || "";
  if (!secret) throw new Error("OAUTH_STATE_SECRET not configured");

  const parts = state.split(".");
  if (parts.length !== 2) {
    throw new Error("Invalid state format");
  }

  const [payloadB64, signature] = parts as [string, string];

  // Verify HMAC signature using constant-time comparison
  const expectedHmac = crypto.createHmac("sha256", secret);
  expectedHmac.update(payloadB64);
  const expectedSignature = expectedHmac.digest("hex");

  const signatureBytes = Buffer.from(signature as string, "utf8");
  const expectedBytes = Buffer.from(expectedSignature, "utf8");
  if (
    signatureBytes.length !== expectedBytes.length ||
    !crypto.timingSafeEqual(signatureBytes, expectedBytes)
  ) {
    throw new Error("State signature invalid");
  }

  // Parse and validate payload
  const payload = JSON.parse(
    Buffer.from(payloadB64 as string, "base64").toString("utf-8"),
  );

  // Verify iat is recent (within 10 minutes)
  if (Date.now() - payload.iat > 600000) {
    throw new Error("State token expired");
  }

  return {
    projectCuid: payload.projectCuid,
    onboarding: payload.onboarding === true,
    returnTo:
      payload.returnTo === "settings-syncs" ||
      payload.returnTo === "settings-integrations" ||
      payload.returnTo === "settings-bing"
        ? payload.returnTo
        : undefined,
    purpose:
      payload.purpose === "analytics" || payload.purpose === "bing"
        ? payload.purpose
        : "gsc",
    locale: parseOAuthLocale(payload.locale),
  };
}

/**
 * The language a callback returns in. Read from the signed state only: a
 * state that is missing, forged, expired or issued for another connection
 * gives undefined, which means German.
 */
export function readOAuthStateLocale(
  state: unknown,
  purpose: OAuthStatePurpose,
): OAuthLocale | undefined {
  if (typeof state !== "string" || !state) return undefined;
  try {
    const verified = verifySignedOAuthState(state);
    return verified.purpose === purpose ? verified.locale : undefined;
  } catch {
    return undefined;
  }
}

/**
 * AES-256-GCM token encryption. GSC_TOKEN_ENC_KEY encrypts the stored tokens of
 * every provider (Search Console, Analytics, Bing), not only Google's.
 */
export async function encryptToken(token: string): Promise<string> {
  const encKeyEnv = process.env.GSC_TOKEN_ENC_KEY;
  if (!encKeyEnv) throw new Error("GSC_TOKEN_ENC_KEY not configured");
  const key = Buffer.from(encKeyEnv, "hex");
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  let encrypted = cipher.update(token, "utf8", "hex");
  encrypted += cipher.final("hex");
  const authTag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted}`;
}

export async function decryptToken(encrypted: string): Promise<string> {
  const encKeyEnv = process.env.GSC_TOKEN_ENC_KEY;
  if (!encKeyEnv) throw new Error("GSC_TOKEN_ENC_KEY not configured");
  const key = Buffer.from(encKeyEnv, "hex");
  const [ivHex, authTagHex, ciphertext] = encrypted.split(":");
  if (!ivHex || !authTagHex || !ciphertext) {
    throw new Error("Invalid encrypted token format");
  }
  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(authTagHex, "hex");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  let decrypted = decipher.update(ciphertext, "hex", "utf8");
  decrypted += decipher.final("utf8");
  return decrypted;
}

/** Both OAuth flows need the same three env values. */
export function isGoogleOAuthConfigured(): boolean {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID &&
    process.env.GOOGLE_CLIENT_SECRET &&
    process.env.OAUTH_STATE_SECRET &&
    process.env.GSC_TOKEN_ENC_KEY,
  );
}
