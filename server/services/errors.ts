/**
 * Transport-agnostic error thrown by services. Adapters translate it:
 * a Nitro endpoint into createError({ statusCode }), an MCP handler into an
 * Error carrying statusCode. Services cannot throw createError directly
 * because MCP is not HTTP.
 */
export class ServiceError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
    /** Facts a client may act on; only sent along with a 4xx. */
    readonly data?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ServiceError";
  }
}

/** Postgres SQLSTATE for `unique_violation`. */
const UNIQUE_VIOLATION = "23505";

/**
 * Whether an error is a Postgres unique-constraint violation.
 *
 * The cause walk is the whole point. Drizzle wraps every driver error in a
 * `DrizzleQueryError` whose own `.code` is undefined and whose own `.message`
 * is just `Failed query: INSERT INTO ...` — the real `23505` lives on
 * `error.cause.code` (verified against a real Postgres 16: the wrapper is
 * `DrizzleQueryError`, the cause is postgres-js's `PostgresError`). Four
 * separate `code === "23505"` checks were written against the wrapper, so all
 * four missed, and a duplicate group or competitor name answered with an
 * uncaught 500 instead of the 409 the code plainly intends. One of them had
 * a `/unique/i` message fallback bolted on, which misses too, because the
 * wrapper's message does not contain the word.
 *
 * The loop rather than a single `.cause` hop is deliberate: nothing
 * guarantees the nesting depth stays one, and a bound of 5 costs nothing.
 */
export function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth += 1) {
    if ((current as { code?: unknown }).code === UNIQUE_VIOLATION) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}
