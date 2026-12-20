import { createHash, randomBytes } from "node:crypto";

/**
 * An invitation token is 256 random bits, shown once as part of a link. Only
 * its SHA-256 is stored, so a copy of the database cannot be used to accept an
 * invitation.
 */
export function newInvitationToken(): { token: string; sha256: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, sha256: hashInvitationToken(token) };
}

export function hashInvitationToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
