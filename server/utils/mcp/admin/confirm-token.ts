import { createHmac, timingSafeEqual } from "node:crypto";
import { stableJson } from "#server/utils/mcp/audit";

const BUCKET_MS = 60_000;

function sign(args: {
  secret: string;
  tool: string;
  normalizedArgs: unknown;
  sessionId: string;
  bucket: number;
}): string {
  const payload = stableJson({
    tool: args.tool,
    args: args.normalizedArgs,
    sessionId: args.sessionId,
    bucket: args.bucket,
  });
  return createHmac("sha256", args.secret)
    .update(payload ?? "")
    .digest("base64url");
}

export function issueConfirmToken(args: {
  secret: string;
  tool: string;
  normalizedArgs: unknown;
  sessionId: string;
  nowMs: number;
}): string {
  const bucket = Math.floor(args.nowMs / BUCKET_MS);
  return sign({ ...args, bucket });
}

export function verifyConfirmToken(args: {
  token: string;
  secret: string;
  tool: string;
  normalizedArgs: unknown;
  sessionId: string;
  nowMs: number;
}): boolean {
  const currentBucket = Math.floor(args.nowMs / BUCKET_MS);
  for (const bucket of [currentBucket, currentBucket - 1]) {
    const expected = sign({ ...args, bucket });
    const a = Buffer.from(args.token);
    const b = Buffer.from(expected);
    if (a.length === b.length && timingSafeEqual(a, b)) return true;
  }
  return false;
}
