import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { __resetEnvCacheForTests } from "#server/infra/env";
import {
  __getSentryForTests,
  __resetSentryForTests,
  captureError,
  flushErrorTracking,
  initErrorTracking,
  isErrorTrackingEnabled,
  scrubEvent,
} from "#server/infra/sentry";

/**
 * "Inert without a DSN" is a claim that is easy to make and easy to get
 * subtly wrong, so it is asserted rather than asserted-in-a-comment.
 *
 * Wrong in the way that matters: `Sentry.init({ dsn: undefined })` sends no
 * events, so a naive implementation looks correct — while having imported ~3 MB
 * of SDK, patched http/https, registered ESM loader hooks and installed
 * OpenTelemetry instrumentation on a self-hosted box that runs no collector.
 * The test therefore asserts on the module handle, which is the observable
 * proxy for "the SDK was never loaded": it stays null.
 */

const REQUIRED_ENV = {
  DATABASE_URL: "postgres://app:app@localhost:5432/app",
  REDIS_URL: "redis://localhost:6379",
  BETTER_AUTH_URL: "http://localhost:9999",
};

function withEnv(overrides: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries({
    ...REQUIRED_ENV,
    ...overrides,
  })) {
    if (value === undefined) {
      vi.stubEnv(key, "");
    } else {
      vi.stubEnv(key, value);
    }
  }
  __resetEnvCacheForTests();
}

describe("error tracking with no DSN", () => {
  beforeEach(() => {
    __resetSentryForTests();
    withEnv({ SENTRY_DSN: undefined });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    __resetEnvCacheForTests();
    __resetSentryForTests();
  });

  it("reports itself disabled", () => {
    expect(isErrorTrackingEnabled()).toBe(false);
  });

  it("resolves false from init without loading the SDK", async () => {
    await expect(initErrorTracking("server")).resolves.toBe(false);
    expect(__getSentryForTests()).toBeNull();
  });

  it("memoises init, so a second call still loads nothing", async () => {
    await initErrorTracking("worker");
    await initErrorTracking("worker");
    expect(__getSentryForTests()).toBeNull();
  });

  it("captureError is a silent no-op — not a throw, not a warning", async () => {
    await initErrorTracking("worker");

    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const consoleWarn = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);

    expect(() =>
      captureError(new Error("boom"), {
        jobId: "gsc-backfill-7",
        tags: { queue: "gsc-backfill" },
      }),
    ).not.toThrow();
    expect(() => captureError("a bare string")).not.toThrow();
    expect(() => captureError(undefined)).not.toThrow();

    expect(consoleError).not.toHaveBeenCalled();
    expect(consoleWarn).not.toHaveBeenCalled();

    consoleError.mockRestore();
    consoleWarn.mockRestore();
  });

  it("flush resolves immediately rather than waiting on a transport", async () => {
    await initErrorTracking("server");
    await expect(flushErrorTracking(50)).resolves.toBeUndefined();
  });

  it("turns on when a DSN is present", () => {
    withEnv({ SENTRY_DSN: "https://public@glitchtip.example.com/1" });
    expect(isErrorTrackingEnabled()).toBe(true);
  });
});

describe("scrubEvent", () => {
  it("removes secret-bearing keys at any depth", () => {
    const scrubbed = scrubEvent({
      request: {
        headers: { authorization: "Bearer abc", "user-agent": "curl" },
        cookies: { session: "xyz" },
      },
      extra: { apiKey: "k", nested: { clientSecret: "s", projectId: 7 } },
    }) as Record<string, never>;

    expect(JSON.stringify(scrubbed)).not.toContain("Bearer abc");
    expect(JSON.stringify(scrubbed)).not.toContain('"k"');
    expect(JSON.stringify(scrubbed)).not.toContain('"s"');
    // Non-secret context survives, or the event is worthless.
    expect(JSON.stringify(scrubbed)).toContain('"projectId":7');
    expect(JSON.stringify(scrubbed)).toContain("curl");
  });

  it("scrubs credentials out of strings, matching the logger", () => {
    const scrubbed = scrubEvent({
      message: "connect failed for redis://default:hunter2@redis.internal:6379",
    }) as { message: string };

    expect(scrubbed.message).not.toContain("hunter2");
  });
});
