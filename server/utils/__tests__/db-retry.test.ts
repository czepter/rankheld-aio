import { DrizzleQueryError } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { DbUnavailableError, withDbRetry } from "#server/utils/db-retry";

const dropped = (code: string) =>
  new DrizzleQueryError(
    "update ...",
    [],
    Object.assign(new Error(`write ${code} db:5432`), { code }),
  );

describe("withDbRetry and dropped connections", () => {
  it.each(["CONNECTION_CLOSED", "ECONNRESET", "57P01"])(
    "does not repeat on %s unless the caller only reads",
    async (code) => {
      const error = dropped(code);
      const write = vi.fn().mockRejectedValue(error);

      await expect(withDbRetry(write, { baseDelayMs: 0 })).rejects.toBe(error);
      expect(write).toHaveBeenCalledTimes(1);
    },
  );

  it("gives up with a 503 when a read keeps losing the connection", async () => {
    const read = vi.fn().mockRejectedValue(dropped("CONNECTION_CLOSED"));

    await expect(
      withDbRetry(read, { baseDelayMs: 0, retryConnectionErrors: true }),
    ).rejects.toBeInstanceOf(DbUnavailableError);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("does not repeat a pool that was shut down on purpose", async () => {
    const error = dropped("CONNECTION_ENDED");
    const read = vi.fn().mockRejectedValue(error);

    await expect(
      withDbRetry(read, { retryConnectionErrors: true }),
    ).rejects.toBe(error);
    expect(read).toHaveBeenCalledTimes(1);
  });
});
