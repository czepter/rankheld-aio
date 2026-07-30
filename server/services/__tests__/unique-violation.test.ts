import { describe, expect, it } from "vitest";

import { isUniqueViolation } from "#server/services/errors";

/**
 * The shapes below are not invented. They were read off a real Postgres 16
 * through this project's own drizzle-orm and postgres-js versions: the thrown
 * object is a `DrizzleQueryError` whose own `.code` is `undefined` and whose
 * own `.message` is `Failed query: INSERT INTO ...`, wrapping a
 * `PostgresError` on `.cause` that carries `code: "23505"`.
 *
 * That is the entire finding. Four separate call sites tested
 * `error.code === "23505"` against the wrapper, so all four missed, and a
 * duplicate group or competitor name answered with an uncaught 500 instead of
 * the 409 the surrounding code plainly intends. One of them had a
 * `/unique/i` message fallback bolted on, which misses too — the wrapper's
 * message does not contain the word.
 */
function drizzleWrapped(cause: unknown): Error {
  const wrapper = new Error(
    "Failed query: INSERT INTO groups (name) VALUES $1",
  );
  wrapper.name = "DrizzleQueryError";
  (wrapper as Error & { cause?: unknown }).cause = cause;
  return wrapper;
}

function postgresError(code: string): Error {
  const error = new Error(
    'duplicate key value violates unique constraint "keyword_groups_project_name_unique"',
  );
  error.name = "PostgresError";
  (error as Error & { code?: string }).code = code;
  return error;
}

describe("isUniqueViolation", () => {
  it("sees 23505 through drizzle's wrapper — the case every old check missed", () => {
    expect(isUniqueViolation(drizzleWrapped(postgresError("23505")))).toBe(
      true,
    );
  });

  it("still matches an unwrapped driver error", () => {
    expect(isUniqueViolation(postgresError("23505"))).toBe(true);
  });

  it("does not fire on a different constraint violation", () => {
    // 23503 is foreign_key_violation. Answering 409 "name already taken" for
    // it would be a worse bug than the 500 this replaces.
    expect(isUniqueViolation(drizzleWrapped(postgresError("23503")))).toBe(
      false,
    );
  });

  it("does not fire on an ordinary error, or on nothing", () => {
    expect(isUniqueViolation(new Error("connection terminated"))).toBe(false);
    expect(isUniqueViolation(undefined)).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation("23505")).toBe(false);
  });

  it("does not match on the message alone", () => {
    // The old fallback in two of the four sites was `/unique/i` on the
    // message. It never matched drizzle's wrapper, and matching text rather
    // than a code would fire on any error that happened to say "unique".
    const textOnly = new Error("this violates a unique constraint");
    expect(isUniqueViolation(textOnly)).toBe(false);
  });

  it("finds the code however deep the wrapping goes, without looping forever", () => {
    expect(
      isUniqueViolation(drizzleWrapped(drizzleWrapped(postgresError("23505")))),
    ).toBe(true);

    // A self-referential cause must terminate rather than hang.
    const cyclic = new Error("boom") as Error & { cause?: unknown };
    cyclic.cause = cyclic;
    expect(isUniqueViolation(cyclic)).toBe(false);
  });
});
