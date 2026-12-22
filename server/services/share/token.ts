import { createHash, randomBytes } from "node:crypto";

/** 256 random bits in base64url: exactly 43 characters. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

/**
 * A share token is shown once, as part of the link. Only its SHA-256 is stored,
 * so a copy of the database opens no page.
 */
export function newShareToken(): { token: string; sha256: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, sha256: hashShareToken(token) };
}

export function hashShareToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Whether the string can be a token at all; anything else needs no lookup. */
export function isShareToken(value: string): boolean {
  return TOKEN_SHAPE.test(value);
}
