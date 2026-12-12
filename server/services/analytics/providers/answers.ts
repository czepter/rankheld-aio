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

export function asText(value: unknown): string | null {
  if (typeof value === "number") return String(value);
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
