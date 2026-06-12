import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export function base64Url(buffer: Buffer) {
  return buffer.toString("base64url");
}

export function createOpaqueToken(bytes = 32) {
  return base64Url(randomBytes(bytes));
}

export function hashToken(value: string) {
  return base64Url(createHash("sha256").update(value).digest());
}

export function timingSafeStringEqual(left: string, right: string) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  return (
    leftBuffer.length === rightBuffer.length &&
    timingSafeEqual(leftBuffer, rightBuffer)
  );
}

export function verifyPkceS256(verifier: string, challenge: string) {
  return timingSafeStringEqual(hashToken(verifier), challenge);
}
