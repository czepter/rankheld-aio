import { createHash } from "node:crypto";

/**
 * Canonical JSON of the normalised params: object keys sorted, strings
 * trimmed, `undefined` dropped. Two requests that mean the same thing produce
 * the same text, so they share one cache entry.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function canonicalize(value: unknown): unknown {
  if (typeof value === "string") return value.trim();
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort()
        .map((key) => [key, canonicalize(record[key])]),
    );
  }
  return value;
}

/** sha256 hex of provider, endpoint and the canonical JSON of the params. */
export function buildCacheKey(
  provider: string,
  endpoint: string,
  normalizedParams: unknown,
): string {
  return createHash("sha256")
    .update(`${provider}\n${endpoint}\n${canonicalJson(normalizedParams)}`)
    .digest("hex");
}
