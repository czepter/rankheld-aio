import { describe, expect, it } from "vitest";

import { withDbRetry } from "../db-retry";

// drizzle-orm rethrows the postgres-js driver error wrapped as `.cause`
// (the production log showed: "Failed query: ..." with `[CAUSE] PostgresError { code: '53200' }`).
function drizzlePgError(code: string) {
  return Object.assign(new Error("Failed query: select ..."), {
    cause: Object.assign(new Error("driver error"), { code }),
  });
}

describe("withDbRetry", () => {
  it("returns the result without retrying on success", async () => {
    let calls = 0;
    const result = await withDbRetry(async () => {
      calls++;
      return "ok";
    });

    expect(result).toBe("ok");
    expect(calls).toBe(1);
  });

  it("retries a transient out_of_memory (53200) error and resolves", async () => {
    let calls = 0;
    const result = await withDbRetry(
      async () => {
        calls++;
        if (calls < 3) throw drizzlePgError("53200");
        return "ok";
      },
      { retries: 3, baseDelayMs: 0 },
    );

    expect(result).toBe("ok");
    expect(calls).toBe(3);
  });

  it("does not retry non-transient errors and rethrows the original", async () => {
    let calls = 0;
    await expect(
      withDbRetry(
        async () => {
          calls++;
          throw drizzlePgError("23505"); // unique_violation
        },
        { retries: 2, baseDelayMs: 0 },
      ),
    ).rejects.toMatchObject({ cause: { code: "23505" } });

    expect(calls).toBe(1);
  });

  it("throws a retryable 503 after exhausting retries on a transient error", async () => {
    let calls = 0;
    await expect(
      withDbRetry(
        async () => {
          calls++;
          throw drizzlePgError("53200");
        },
        { retries: 2, baseDelayMs: 0 },
      ),
    ).rejects.toMatchObject({ statusCode: 503, data: { retryable: true } });

    expect(calls).toBe(3); // initial attempt + 2 retries
  });
});
