import { describe, expect, it } from "vitest";
import { mapWithConcurrency } from "../concurrency";

const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

describe("mapWithConcurrency", () => {
  it("returns results in input order regardless of completion order", async () => {
    const results = await mapWithConcurrency([10, 30, 20], 2, async (ms, i) => {
      await new Promise((res) => setTimeout(res, ms));
      return `${i}:${ms}`;
    });

    expect(results).toEqual(["0:10", "1:30", "2:20"]);
  });

  it("never runs more than `limit` tasks at once", async () => {
    let active = 0;
    let peak = 0;
    const gates = Array.from({ length: 6 }, () => deferred());

    const run = mapWithConcurrency(gates, 2, async (gate) => {
      active += 1;
      peak = Math.max(peak, active);
      await gate.promise;
      active -= 1;
    });

    // Let the first batch start, then release gates one at a time.
    await Promise.resolve();
    for (const gate of gates) {
      gate.resolve();
      await new Promise((res) => setTimeout(res, 0));
    }

    await run;
    expect(peak).toBe(2);
  });

  it("handles an empty input list", async () => {
    expect(await mapWithConcurrency([], 3, async () => 1)).toEqual([]);
  });

  it("treats a limit larger than the list like Promise.all", async () => {
    const results = await mapWithConcurrency([1, 2, 3], 10, async (n) => n * 2);
    expect(results).toEqual([2, 4, 6]);
  });

  it("clamps a non-positive limit to 1 (fully sequential)", async () => {
    let active = 0;
    let peak = 0;
    const results = await mapWithConcurrency([1, 2, 3], 0, async (n) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((res) => setTimeout(res, 1));
      active -= 1;
      return n;
    });

    expect(results).toEqual([1, 2, 3]);
    expect(peak).toBe(1);
  });
});
