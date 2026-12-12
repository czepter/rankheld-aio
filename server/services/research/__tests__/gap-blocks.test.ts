import { describe, expect, it, vi } from "vitest";

import type { RankedKeywordItem } from "#server/services/provider/calls/domain-research-parse";
import { GAP_BLOCK_ROWS } from "~~/shared/types/competitor-research";

import {
  RunBudget,
  blockLimit,
  blockParams,
  loadGap,
  remainingBlockIndices,
  summarizeDomain,
  worstCaseBlocks,
  type BlockFetcher,
  type BlockOutcome,
  type DomainLoad,
} from "../gap-blocks";

// The module reaches the gateway, which opens the pool at import. Nothing here
// calls it: the fetcher is injected.
vi.mock("#server/db", () => ({ db: {} }));

const item = (i: number): RankedKeywordItem => ({
  keyword: `k${i}`,
  rank: 1,
  volume: 1,
  estimatedTraffic: 1,
  cpc: null,
  rankingUrl: null,
  difficulty: null,
});
const ok = (
  rows: number,
  limit = GAP_BLOCK_ROWS,
  total: number | null = null,
): BlockOutcome => ({
  kind: "ok",
  rows: Array.from({ length: rows }, (_, i) => item(i)),
  total,
  limit,
  cached: false,
  costUsd: 0.1,
  fetchedAt: new Date(0),
});
const failed = (): BlockOutcome => ({
  kind: "error",
  error: new (class extends Error {})("x") as never,
});

describe("block arithmetic", () => {
  it("asks for full blocks and a shorter last block once the total is known", () => {
    expect(blockLimit(0, 3000, null)).toBe(500);
    expect(blockLimit(0, 1000, 120)).toBe(500);
    expect(blockLimit(1, 1000, null)).toBe(500);
    expect(blockLimit(1, 3000, 800)).toBe(300);
    expect(blockLimit(5, 3000, 48_210)).toBe(500);
    expect(worstCaseBlocks(1000)).toBe(2);
    expect(worstCaseBlocks(3000)).toBe(6);
  });

  it("has a block span the rows the offset says", () => {
    const p = blockParams(
      { nationalLocationCode: 2276, languageCode: "de" },
      "x.de",
      2,
      300,
    );
    expect(p).toMatchObject({
      target: { host: "x.de", path: "", scope: "subdomains" },
      page: 1,
      pageSize: 300,
      offset: 1000,
    });
    expect(p.filters).toBeUndefined();
    // rows of equal traffic keep one order between the blocks
    expect(p.stableOrder).toBe(true);
  });

  it("plans the blocks behind the first from what the first says", () => {
    const first = (rows: number, total: number | null) => ({
      rows,
      limit: 500,
      total,
    });
    expect(remainingBlockIndices(1000, first(500, 48_210))).toEqual([1]);
    expect(remainingBlockIndices(3000, first(500, 48_210))).toEqual([
      1, 2, 3, 4, 5,
    ]);
    expect(remainingBlockIndices(3000, first(500, 1200))).toEqual([1, 2]);
    expect(remainingBlockIndices(3000, first(500, null))).toEqual([
      1, 2, 3, 4, 5,
    ]);
    // the list ended inside the first block
    expect(remainingBlockIndices(3000, first(120, 120))).toEqual([]);
    // the provider's total decides: a block with fewer usable rows than asked
    // for (a row the reader could not use) is no end of the list
    expect(remainingBlockIndices(3000, first(497, 48_210))).toEqual([
      1, 2, 3, 4, 5,
    ]);
    expect(remainingBlockIndices(1000, first(497, 700))).toEqual([1]);
    // without a total a short block ends the list
    expect(remainingBlockIndices(3000, first(497, null))).toEqual([]);
    expect(remainingBlockIndices(1000, first(500, 500))).toEqual([]);
  });
});

describe("summarizeDomain", () => {
  const at = (hours: number, stale: boolean): BlockOutcome => ({
    ...(ok(500, 500, 900) as Extract<BlockOutcome, { kind: "ok" }>),
    fetchedAt: new Date(hours * 3_600_000),
    stale,
  });
  const oneFetch = (...blocks: BlockOutcome[]) =>
    summarizeDomain(load(blocks, blocks.length), 1000).oneFetch;

  it("takes blocks for one list only when all are fresh or all old, and close in time", () => {
    expect(oneFetch(at(0, false), at(1, false))).toBe(true);
    expect(oneFetch(at(0, true), at(1, true))).toBe(true);
    expect(oneFetch(at(0, false), at(1, true))).toBe(false);
    expect(oneFetch(at(0, true), at(13, true))).toBe(false);
  });

  it("ends the list behind a block that was asked for fewer rows than a full one", () => {
    const s = summarizeDomain(
      load([ok(500, 500, 2340), ok(242, 242), ok(500)], 3),
      3000,
    );
    expect(s).toMatchObject({ loadedRows: 742, status: "partial" });
  });

  const load = (blocks: BlockOutcome[], planned: number): DomainLoad => ({
    target: { host: "x.de", role: "competitor" },
    blocks,
    planned,
  });

  it("is complete with the counts of the story: 1,000 loaded of 48,210 is truncated", () => {
    const s = summarizeDomain(load([ok(500, 500, 48_210), ok(500)], 2), 1000);
    expect(s).toMatchObject({
      status: "complete",
      loadedRows: 1000,
      totalRows: 48_210,
      truncated: true,
      missingBlocks: 0,
    });
  });

  it("does not call a finished list truncated because a row was left out of a block", () => {
    const s = summarizeDomain(load([ok(497, 500, 500)], 1), 1000);
    expect(s).toMatchObject({
      status: "complete",
      loadedRows: 497,
      totalRows: 500,
      truncated: false,
    });
    const cut = summarizeDomain(load([ok(497, 500, 900), ok(400)], 2), 1000);
    expect(cut.truncated).toBe(false);
    expect(summarizeDomain(load([ok(497, 500, 5000)], 1), 500).truncated).toBe(
      true,
    );
  });

  it("is not truncated when everything the provider has is loaded", () => {
    const s = summarizeDomain(load([ok(300, 500, 300)], 1), 1000);
    expect(s).toMatchObject({
      status: "complete",
      loadedRows: 300,
      totalRows: 300,
      truncated: false,
    });
  });

  it("knows the list ended when the provider gives no total and the last block is short", () => {
    const s = summarizeDomain(load([ok(500), ok(120)], 2), 1000);
    expect(s).toMatchObject({ totalRows: 620, truncated: false });
    const open = summarizeDomain(load([ok(500), ok(500)], 2), 1000);
    expect(open).toMatchObject({ totalRows: null, truncated: true });
  });

  it("keeps the paid blocks in front of a failed one and names what is missing", () => {
    const s = summarizeDomain(
      load([ok(500, 500, 9000), ok(500), failed(), ok(500)], 4),
      2000,
    );
    expect(s.status).toBe("partial");
    expect(s.loadedRows).toBe(1000);
    expect(s.missingBlocks).toBe(2);
    expect(s.error).toBeDefined();
  });

  it("is failed or not loaded without a first block", () => {
    expect(summarizeDomain(load([failed()], 0), 1000)).toMatchObject({
      status: "failed",
      loadedRows: 0,
      totalRows: null,
      missingBlocks: 2,
    });
    expect(
      summarizeDomain(
        load([{ kind: "skipped", reason: "dependency" }], 0),
        1000,
      ).status,
    ).toBe("not_loaded");
  });
});

describe("loadGap order", () => {
  const targets = [
    { host: "own.de", role: "own" as const },
    { host: "a.de", role: "competitor" as const },
    { host: "b.de", role: "competitor" as const },
  ];

  function recording(
    overrides: (host: string, index: number) => BlockOutcome | null,
  ) {
    const calls: string[] = [];
    const fetcher: BlockFetcher = async (host, index, limit) => {
      calls.push(`${host}#${index}`);
      return overrides(host, index) ?? ok(limit, limit, 5000);
    };
    return { calls, fetcher };
  }

  it("loads the own first block, then the competitors, then the rest of each domain", async () => {
    const { calls, fetcher } = recording(() => null);
    const loads = await loadGap(targets, 1000, fetcher, {
      stopOnFailure: true,
    });
    expect(calls[0]).toBe("own.de#0");
    expect(new Set(calls.slice(1, 3))).toEqual(new Set(["a.de#0", "b.de#0"]));
    expect(calls.slice(3).sort()).toEqual(["a.de#1", "b.de#1", "own.de#1"]);
    expect(loads.map((l) => l.planned)).toEqual([2, 2, 2]);
  });

  it("sends nothing for the competitors when the own first block failed", async () => {
    const { calls, fetcher } = recording((host) =>
      host === "own.de" ? failed() : null,
    );
    const loads = await loadGap(targets, 3000, fetcher, {
      stopOnFailure: true,
    });
    expect(calls).toEqual(["own.de#0"]);
    expect(loads[1]!.blocks[0]).toEqual({
      kind: "skipped",
      reason: "dependency",
    });
  });

  it("sends no block behind one that failed", async () => {
    const { calls, fetcher } = recording((host, index) =>
      host === "a.de" && index === 1 ? failed() : null,
    );
    const loads = await loadGap(targets, 3000, fetcher, {
      stopOnFailure: true,
    });
    expect(calls.filter((c) => c.startsWith("a.de"))).toEqual([
      "a.de#0",
      "a.de#1",
    ]);
    expect(loads[1]!.blocks[2]).toEqual({
      kind: "skipped",
      reason: "dependency",
    });
    expect(calls.filter((c) => c.startsWith("b.de")).length).toBe(6);
  });

  it("walks everything when it only reads (no dependencies between reads)", async () => {
    const { calls, fetcher } = recording((host) =>
      host === "own.de" ? failed() : null,
    );
    await loadGap(targets, 1000, fetcher, { stopOnFailure: false });
    expect(calls).toContain("a.de#0");
    expect(calls).toContain("b.de#0");
  });
});

describe("RunBudget", () => {
  it("holds the worst case of calls in flight against the ceiling, then settles to what was spent", () => {
    const budget = new RunBudget(0.3);
    const a = budget.hold(0.1)!;
    const b = budget.hold(0.1)!;
    expect(a.ceilingUsd).toBeCloseTo(0.3);
    expect(b.ceilingUsd).toBeCloseTo(0.2);
    expect(budget.hold(0.15)).toBeNull();
    a.settle(0.04);
    b.settle(0.1);
    expect(budget.spentUsd).toBeCloseTo(0.14);
    expect(budget.hold(0.15)).not.toBeNull();
  });

  it("counts a failed call's cost and settles only once", () => {
    const budget = new RunBudget(0.2);
    const a = budget.hold(0.12)!;
    a.settle(0.12);
    a.settle(0.12);
    expect(budget.spentUsd).toBeCloseTo(0.12);
    expect(budget.hold(0.12)).toBeNull();
  });

  it("has no ceiling when none was given", () => {
    const budget = new RunBudget(undefined);
    const a = budget.hold(1000)!;
    expect(a.ceilingUsd).toBeUndefined();
  });

  it("lets a free call through whatever is left", () => {
    const budget = new RunBudget(0.1);
    budget.hold(0.1)!.settle(0.1);
    expect(budget.hold(0)).not.toBeNull();
  });
});
