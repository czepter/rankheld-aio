import crypto from "crypto";

const APP_URL = process.env.BETTER_AUTH_URL ?? "http://localhost:9999";
const REDIRECT_URI = `${APP_URL}/api/gsc/oauth-callback`;

let googleAuthPromise:
  Promise<typeof import("google-auth-library")> | undefined;

export async function getOAuthClient() {
  googleAuthPromise ??= import("google-auth-library");
  const { OAuth2Client } = await googleAuthPromise;
  return new OAuth2Client(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    REDIRECT_URI,
  );
}

export function createOAuthState(
  projectCuid: string,
  options: { onboarding?: boolean; returnTo?: "settings-syncs" } = {},
): string {
  const secret = process.env.OAUTH_STATE_SECRET || "";
  if (!secret) throw new Error("OAUTH_STATE_SECRET not configured");

  const iat = Date.now();
  const payload = {
    projectCuid,
    iat,
    onboarding: options.onboarding === true,
    returnTo: options.returnTo,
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

export function verifyOAuthState(state: string): {
  projectCuid: string;
  onboarding: boolean;
  returnTo?: "settings-syncs";
} {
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

  if (
    !crypto.timingSafeEqual(
      Buffer.from(signature as string, "utf8"),
      Buffer.from(expectedSignature, "utf8"),
    )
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
      payload.returnTo === "settings-syncs" ? "settings-syncs" : undefined,
  };
}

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
