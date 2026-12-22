import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { ServiceError } from "#server/services/errors";
import { ComparisonUnavailableError } from "#server/services/page-comparison/errors";
import { ProviderError } from "#server/services/provider/errors";
import {
  handleSecretUrlError,
  handleServiceError,
} from "#server/utils/service-error-http";

const API_DIR = fileURLToPath(new URL("../../api", import.meta.url));

/**
 * `server/api/resend-verification.post.ts` is the one deliberate exception:
 * it maps each ServiceError status onto a fixed, hand-written client message
 * (see `5c62750` — the SMTP driver text it used to forward was the leak).
 * That is a different translation, not a copy of this one, so it is listed
 * here explicitly rather than silently tolerated by a loose pattern.
 */
const ALLOWED_OWN_TRANSLATION = new Set(["resend-verification.post.ts"]);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "__tests__") return [];
      return walk(full);
    }
    return entry.endsWith(".ts") &&
      !entry.endsWith(".test.ts") &&
      !entry.endsWith(".itest.ts")
      ? [full]
      : [];
  });
}

describe("handleServiceError", () => {
  it("forwards a 4xx ServiceError message — the client is meant to read it", () => {
    try {
      handleServiceError(new ServiceError(404, "Project not found"));
      expect.unreachable("handleServiceError must throw");
    } catch (error) {
      expect(error).toMatchObject({
        statusCode: 404,
        statusMessage: "Project not found",
      });
    }
  });

  it("keeps the public data of the two comparison refusals on a 503", () => {
    try {
      handleServiceError(
        new ComparisonUnavailableError("The comparison queue is full", {
          code: "queue_busy",
          retryAfterSeconds: 300,
        }),
      );
      expect.unreachable("handleServiceError must throw");
    } catch (error) {
      expect(error).toMatchObject({
        statusCode: 503,
        data: { code: "queue_busy", retryAfterSeconds: 300 },
      });
      expect(error).not.toMatchObject({
        statusMessage: "The comparison queue is full",
      });
    }
  });

  it("forwards only the code of a ProviderError, never its message", () => {
    try {
      handleServiceError(
        new ProviderError("provider_out_of_balance", "internal: balance 0.00"),
      );
      expect.unreachable("handleServiceError must throw");
    } catch (error) {
      expect(error).toMatchObject({
        statusCode: 503,
        data: { code: "provider_out_of_balance" },
      });
      expect(
        (error as { statusMessage?: string }).statusMessage ?? "",
      ).not.toContain("balance 0.00");
    }
  });

  it("forwards only the code of a ProviderError below 500 too", () => {
    try {
      handleServiceError(
        new ProviderError(
          "provider_rate_limited",
          "DataForSEO /v3/serp/google: too many requests",
        ),
      );
      expect.unreachable("handleServiceError must throw");
    } catch (error) {
      expect(error).toMatchObject({
        statusCode: 429,
        data: { code: "provider_rate_limited" },
      });
      expect(JSON.stringify(error)).not.toMatch(/DataForSEO|v3\/serp|too many/);
      expect((error as { statusMessage?: string }).statusMessage).toBeFalsy();
    }
  });

  it("suppresses a 5xx ServiceError message — it is internal detail", () => {
    try {
      handleServiceError(
        new ServiceError(
          500,
          'duplicate key value violates unique constraint "gsc_daily_unique"',
        ),
      );
      expect.unreachable("handleServiceError must throw");
    } catch (error) {
      expect((error as { statusCode: number }).statusCode).toBe(500);
      // The whole point: nothing from the message reaches the client.
      expect(JSON.stringify(error)).not.toContain("gsc_daily_unique");
      expect((error as { statusMessage?: string }).statusMessage).toBeFalsy();
    }
  });

  it("treats 502 as 5xx too, not just 500", () => {
    try {
      handleServiceError(
        new ServiceError(502, "SMTP relay refused: 550 5.1.1"),
      );
      expect.unreachable("handleServiceError must throw");
    } catch (error) {
      expect((error as { statusCode: number }).statusCode).toBe(502);
      expect(JSON.stringify(error)).not.toContain("5.1.1");
    }
  });

  it("rethrows a non-ServiceError untouched", () => {
    const original = new Error("some unexpected failure");
    expect(() => handleServiceError(original)).toThrow(original);
  });
});

describe("handleSecretUrlError", () => {
  it("turns an unexpected error into a handled 500 that keeps the cause", () => {
    const original = new Error("connection refused");
    try {
      handleSecretUrlError(original);
    } catch (error) {
      expect(error).toMatchObject({
        statusCode: 500,
        cause: original,
        unhandled: false,
        fatal: false,
      });
      return;
    }
    expect.unreachable("handleSecretUrlError must throw");
  });

  it("translates a ServiceError like everywhere else", () => {
    expect(() =>
      handleSecretUrlError(new ServiceError(404, "Invitation not found")),
    ).toThrow(expect.objectContaining({ statusCode: 404 }));
  });
});

describe("no endpoint hand-rolls the ServiceError translation", () => {
  // The defect this replaces was drift between hand-copied catch blocks, so
  // the guard has to be that no second copy exists — not that the helper is
  // imported somewhere. Adding a fresh `if (error instanceof ServiceError)`
  // to any endpoint fails this test, which is exactly the regression that
  // let seven endpoints leak 5xx text.
  it("leaves `instanceof ServiceError` in no adapter but the documented exception", () => {
    const offenders = walk(API_DIR).filter((file) => {
      if (ALLOWED_OWN_TRANSLATION.has(file.split("/").pop()!)) return false;
      return readFileSync(file, "utf8").includes("instanceof ServiceError");
    });

    expect(offenders.map((f) => f.slice(API_DIR.length + 1))).toEqual([]);
  });

  it("still sees the files it is scanning (the scan itself is not vacuous)", () => {
    // A walk() that silently returned [] would make the assertion above pass
    // forever. Pin that it really does reach the adapters.
    const files = walk(API_DIR);
    expect(files.length).toBeGreaterThan(50);
    expect(files.some((f) => f.endsWith("projects/index.post.ts"))).toBe(true);
  });
});
