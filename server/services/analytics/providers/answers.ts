import { AnalyticsClientError } from "./errors";

/** Reading what a source answered: nothing is taken on trust. */

export function unexpectedAnswer(): AnalyticsClientError {
  return new AnalyticsClientError(
    "The source answered in an unexpected shape",
    "QUERY_ERROR",
  );
}

export function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw unexpectedAnswer();
  }
  return value as Record<string, unknown>;
}

export function asList(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw unexpectedAnswer();
  return value;
}

/** A finite, non-negative number (also as a numeric string), else null. */
export function asNumber(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

/** A number the answer has to have. */
export function requireNumber(value: unknown): number {
  const number = asNumber(value);
  if (number === null) throw unexpectedAnswer();
  return number;
}

/**
 * The visit count of one entry. No visits is an empty entry, a null or empty
 * count, or a zero. Anything else is not read as "no visits": that would
 * remove stored days.
 */
export function visitCount(
  entry: Record<string, unknown>,
  field: string,
): number {
  if (Object.keys(entry).length === 0) return 0;
  const value = entry[field];
  if (value === null || value === "") return 0;
  return requireNumber(value);
}

export function asText(value: unknown): string | null {
  if (typeof value === "number") return String(value);
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
