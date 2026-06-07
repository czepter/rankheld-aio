/**
 * Thrown when an idempotent DB read keeps hitting a transient server-side
 * squeeze. Shaped so nitro's `createError(err)` surfaces it as a retryable 503
 * (it copies `statusCode`/`statusMessage`/`data`) instead of a raw 500 — no h3
 * import needed, so the retry logic stays unit-testable in isolation.
 */
export class DbUnavailableError extends Error {
  readonly statusCode = 503;
  readonly statusMessage = "Database temporarily unavailable";
  readonly data = { retryable: true };
  readonly fatal = false;

  constructor(cause?: unknown) {
    super("Database temporarily unavailable", { cause });
    this.name = "DbUnavailableError";
  }
}

/**
 * Transient Postgres SQLSTATE codes worth retrying. These signal a momentary
 * resource squeeze on the server/host, not a problem with the query itself:
 *   53200 out_of_memory          — backend/host could not allocate (the OOM bug)
 *   53300 too_many_connections   — pool briefly saturated
 *   57P03 cannot_connect_now     — server still starting up
 *   08xxx connection_exception   — connection dropped mid-flight
 * Deliberately NOT retried: 53100 (disk_full) and any logic/constraint error —
 * retrying those just delays the real failure.
 */
const TRANSIENT_PG_CODES = new Set([
  "53200",
  "53300",
  "57P03",
  "08000",
  "08001",
  "08003",
  "08006",
]);

/** drizzle rethrows the driver error wrapped as `.cause`, so walk the chain. */
function pgErrorCode(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth++) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string") return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

const sleep = (ms: number) =>
  ms > 0
    ? new Promise((resolve) => setTimeout(resolve, ms))
    : Promise.resolve();

export interface DbRetryOptions {
  /** Retries after the initial attempt. Total attempts = retries + 1. */
  retries?: number;
  /** Base backoff; grows exponentially per retry (`base * 2**attempt`). */
  baseDelayMs?: number;
}

/**
 * Run an idempotent DB read and retry it through transient server-side squeezes
 * (see {@link TRANSIENT_PG_CODES}). On success returns the result. Non-transient
 * errors rethrow unchanged. If every retry hits a transient error, throws a
 * retryable 503 instead of a raw 500 so the client/proxy can back off and retry.
 */
export async function withDbRetry<T>(
  fn: () => Promise<T>,
  options: DbRetryOptions = {},
): Promise<T> {
  const { retries = 2, baseDelayMs = 150 } = options;

  let lastTransient: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      const code = pgErrorCode(error);
      if (!code || !TRANSIENT_PG_CODES.has(code)) throw error;
      lastTransient = error;
      if (attempt < retries) await sleep(baseDelayMs * 2 ** attempt);
    }
  }

  throw new DbUnavailableError(lastTransient);
}
