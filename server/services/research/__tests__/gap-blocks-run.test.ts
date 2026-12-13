import { beforeEach, describe, expect, it, vi } from "vitest";

import { ProviderError } from "#server/services/provider/errors";

import { RunBudget, runFetcher } from "../gap-blocks";

// The gateway opens a database pool at import; nothing here reaches it.
vi.mock("#server/db", () => ({ db: {} }));
vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  }),
}));

const fetchRankedKeywords = vi.hoisted(() =>
  Object.assign(vi.fn(), { estimate: vi.fn(), peek: vi.fn() }),
);
vi.mock("#server/services/provider/calls/domain-research", () => ({
  fetchRankedKeywords,
}));

const ctx = { feature: "competitor_research" } as never;
const market = { nationalLocationCode: 2276, languageCode: "de" };

beforeEach(() => {
  fetchRankedKeywords.mockReset();
  fetchRankedKeywords.estimate.mockReset();
  fetchRankedKeywords.estimate.mockResolvedValue({ maxUsd: 0.07 });
});

describe("runFetcher", () => {
  it("turns an unexpected error into a failed block, so the blocks paid before it are still recorded", async () => {
    const budget = new RunBudget(undefined);
    fetchRankedKeywords
      .mockResolvedValueOnce({
        data: { rows: [], total: 10 },
        costUsd: 0.07,
        cached: false,
        fetchedAt: new Date(0),
      })
      .mockRejectedValueOnce(new TypeError("cannot read x of undefined"));
    const fetch = runFetcher(ctx, market, budget, true);

    const first = await fetch("a.de", 0, 500);
    const second = await fetch("a.de", 1, 500);
    const third = await fetch("a.de", 2, 500);

    expect(first.kind).toBe("ok");
    expect(second).toMatchObject({
      kind: "error",
      error: { statusCode: 500, data: { code: "internal_error" } },
    });
    // the message says nothing about what went wrong inside
    expect(JSON.stringify(second)).not.toContain("undefined");
    // and no further paid call is sent after it
    expect(third).toEqual({ kind: "skipped", reason: "halted" });
    expect(budget.spentUsd).toBeCloseTo(0.07, 8);
  });

  it("counts what a failed call was billed, and an unknown amount as nothing", async () => {
    const budget = new RunBudget(undefined);
    const billed = new ProviderError(
      "provider_failed",
      "x",
      50000,
      false,
      0.012,
    );
    fetchRankedKeywords.mockRejectedValueOnce(billed);
    const outcome = await runFetcher(ctx, market, budget, true)("a.de", 0, 500);
    expect(outcome.kind).toBe("error");
    expect(budget.spentUsd).toBeCloseTo(0.012, 8);
  });

  it("settles a failure of the estimate too instead of leaving the hold open", async () => {
    const budget = new RunBudget(1);
    fetchRankedKeywords.estimate.mockRejectedValueOnce(new Error("cache down"));
    const outcome = await runFetcher(ctx, market, budget, true)("a.de", 0, 500);
    expect(outcome).toMatchObject({ kind: "error" });
    expect(budget.hold(1)).not.toBeNull();
  });
});
