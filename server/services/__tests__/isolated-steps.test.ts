import { describe, expect, it, vi } from "vitest";

import { runIsolatedSteps } from "../isolated-steps";

describe("runIsolatedSteps", () => {
  it("returns every step's result", async () => {
    await expect(
      runIsolatedSteps({ a: async () => 1, b: async () => 2 }),
    ).resolves.toEqual({ a: 1, b: 2 });
  });

  it("runs the later steps after a failure and throws at the end", async () => {
    const later = vi.fn(async () => 3);
    await expect(
      runIsolatedSteps({
        broken: async () => {
          throw new Error("boom");
        },
        later,
      }),
    ).rejects.toThrow("Failed steps: broken");
    expect(later).toHaveBeenCalledOnce();
  });
});
