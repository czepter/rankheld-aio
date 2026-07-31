import {
  __createLoggerForTests,
  __resetLoggerForTests,
  __setLoggerForTests,
} from "#server/infra/logger";

/**
 * Capture structured log output in a test.
 *
 * Replaces `console` spies. A test that used to assert
 * `expect(errSpy).toHaveBeenCalledWith("[Cron] Error stopping cron job:", err)`
 * now asserts on the fields — which is the point of the migration, since it is
 * the fields the operator greps by, not the prose.
 *
 * The captured logger is built from the production options
 * (`__createLoggerForTests`), so redaction, the message scrubber and the
 * serializers all apply exactly as they do in production. A test asserting on
 * a field that production redacts will therefore see `[REDACTED]`, which is
 * correct and occasionally surprising.
 *
 * Level is `trace`, so debug-level breadcrumbs are visible even though the
 * test-environment default is `warn`.
 */
export interface CapturedLog {
  level: string;
  msg?: string;
  [key: string]: unknown;
}

export interface LogCapture {
  /** Every line emitted since capture started, parsed. */
  readonly lines: CapturedLog[];
  /** Lines at one level, the usual assertion target. */
  at(level: string): CapturedLog[];
  /** Restore the real logger. Call from afterEach. */
  restore(): void;
}

export function captureLogs(): LogCapture {
  const lines: CapturedLog[] = [];

  const logger = __createLoggerForTests({
    write(chunk: string) {
      for (const line of chunk.split("\n")) {
        if (line.trim() === "") continue;
        try {
          lines.push(JSON.parse(line) as CapturedLog);
        } catch {
          // A transport that emits non-JSON is a bug in the logger config, not
          // in the test using it — surface it rather than swallowing.
          lines.push({ level: "unparsed", msg: line });
        }
      }
    },
  });

  __setLoggerForTests(logger);

  return {
    lines,
    at: (level: string) => lines.filter((line) => line.level === level),
    restore: () => __resetLoggerForTests(),
  };
}
