import { createHmac, timingSafeEqual } from "node:crypto";
import { stableJson } from "#server/utils/mcp/audit";

const BUCKET_MS = 60_000;

/** The user MCP also signs who the token was issued to. */
type Owner = { userId: string; clientId: string };

function sign(args: {
  secret: string;
  tool: string;
  normalizedArgs: unknown;
  sessionId: string;
  owner?: Owner;
  bucket: number;
}): string {
  const payload = stableJson({
    tool: args.tool,
    args: args.normalizedArgs,
    sessionId: args.sessionId,
    userId: args.owner?.userId,
    clientId: args.owner?.clientId,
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
  owner?: Owner;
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
  owner?: Owner;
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
