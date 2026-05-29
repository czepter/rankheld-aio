import { google } from "googleapis";
import crypto from "crypto";
import { db } from "~/server/db";
import { gscConnections } from "~/server/db/schema.postgres";
import { eq } from "drizzle-orm";

const REDIRECT_URI = process.env.NUXT_PUBLIC_APP_URL
  ? `${process.env.NUXT_PUBLIC_APP_URL}/api/gsc/oauth-callback`
  : "http://localhost:3000/api/gsc/oauth-callback";

export function getOAuthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    REDIRECT_URI,
  );
}

export function createOAuthStateJwt(
  userId: string,
  projectCuid: string,
  csrfToken: string,
) {
  // Simple base64 encoding (in production, use proper JWT)
  const payload = { userId, projectCuid, csrfToken, iat: Date.now() };
  return Buffer.from(JSON.stringify(payload)).toString("base64");
}

export function verifyOAuthStateJwt(state: string) {
  const payload = JSON.parse(Buffer.from(state, "base64").toString("utf-8"));
  // Verify iat is recent (within 10 minutes)
  if (Date.now() - payload.iat > 600000) throw new Error("State token expired");
  return payload;
}

export async function encryptToken(token: string): Promise<string> {
  const key = Buffer.from(process.env.GSC_TOKEN_ENC_KEY || "", "hex");
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  let encrypted = cipher.update(token, "utf8", "hex");
  encrypted += cipher.final("hex");
  const authTag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted}`;
}

export async function decryptToken(encrypted: string): Promise<string> {
  const key = Buffer.from(process.env.GSC_TOKEN_ENC_KEY || "", "hex");
  const [ivHex, authTagHex, ciphertext] = encrypted.split(":");
  const iv = Buffer.from(ivHex, "hex");
  const authTag = Buffer.from(authTagHex, "hex");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  let decrypted = decipher.update(ciphertext, "hex", "utf8");
  decrypted += decipher.final("utf8");
  return decrypted;
}
