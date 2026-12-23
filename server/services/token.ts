import { createHash, randomBytes } from "node:crypto";

/** 256 random bits in base64url: exactly 43 characters. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

/**
 * A token that is shown once, as part of a link. Only its SHA-256 is stored,
 * so a copy of the database opens nothing.
 */
export function newSecretToken(): { token: string; sha256: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, sha256: hashSecretToken(token) };
}

export function hashSecretToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Whether the string can be a token at all; anything else needs no lookup. */
export function isSecretToken(value: string): boolean {
  return TOKEN_SHAPE.test(value);
}
