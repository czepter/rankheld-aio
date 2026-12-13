import { componentLogger } from "#server/infra/logger";
import * as providerCacheRepo from "#server/repositories/provider-cache.repo";
import { ServiceError } from "#server/services/errors";
import {
  RANKED_KEYWORDS_PATH,
  fetchRankedKeywords,
} from "#server/services/provider/calls/domain-research";
import { domainResearchEstimate } from "#server/services/provider/calls/domain-research-price";
import type {
  RankedKeywordItem,
  RankedKeywordsAnswer,
} from "#server/services/provider/calls/domain-research-parse";
import {
  buildRankedKeywordsRequest,
  type RankedKeywordsParams,
} from "#server/services/provider/calls/domain-research-request";
import {
  CostAboveMaxError,
  ProviderError,
} from "#server/services/provider/errors";
import type {
  ProviderCachedResult,
  ProviderCallContext,
  ProviderStoredResult,
} from "#server/services/provider/types";
import { SpendLimitReachedError } from "#server/services/spend/errors";
import { GAP_BLOCK_ROWS } from "~~/shared/types/competitor-research";
import { PROVIDER_FEATURES } from "~~/shared/utils/provider-features";

import { forOwner } from "#server/services/spend/owner-amounts";

const log = componentLogger("keywordGap");

/**
 * Loads the ranked keywords of the compared domains in blocks (RANKH-53).
 *
 * A domain's list is its top rows by estimated traffic, no filters, loaded in
 * blocks of `GAP_BLOCK_ROWS`. Every block is one request and one cache row, so
 * a second comparison that shares a domain pays only for the blocks it does not
 * hold, and a later block that fails leaves the earlier, paid blocks readable.
 *
 * The same walk runs three ways, only the fetcher differs:
 *
 *   run     calls the provider through the gateway, inside one running budget
 *   peek    reads the live cache only: what a run would cost. Never pays.
 *   stored  reads what was paid for, expired or not, whatever row count a
 *           block was asked with: reopen and export.
 *
 * The order of a run is a chain of dependencies, and a paid call is never
 * sent after one it depends on failed: the own domain's first block first (the
 * gap is meaningless without it), then the competitors' first blocks, then each
 * domain's remaining blocks one after the other (a block is only usable behind
 * its predecessor). Domains run side by side.
 */

export type GapTarget = { host: string; role: "own" | "competitor" };

export type BlockOutcome =
  | {
      kind: "ok";
      rows: RankedKeywordItem[];
      total: number | null;
      /** Rows the block asked for; fewer rows back than this means the list ended. */
      limit: number;
      cached: boolean;
      costUsd: number;
      fetchedAt: Date;
      /** Past its cache time; only `storedFetcher` finds such a block. */
      stale: boolean;
      /** Key of the stored answer, to keep it readable under the search. */
      answerKey: string | null;
    }
  | {
      kind: "missing";
      limit: number;
      /** A retry held back after a billed or timed-out request: not sent until it ends. */
      blocked: boolean;
      expectedUsd: number;
      maxUsd: number;
    }
  | { kind: "error"; error: ServiceError }
  | { kind: "skipped"; reason: "dependency" | "budget" | "halted" };

export type BlockFetcher = (
  host: string,
  index: number,
  limit: number,
) => Promise<BlockOutcome>;

export type Market = { nationalLocationCode: number; languageCode: string };

export function blockParams(
  market: Market,
  host: string,
  index: number,
  limit: number,
): RankedKeywordsParams {
  return {
    target: { host, path: "", scope: "subdomains" },
    locationCode: market.nationalLocationCode,
    languageCode: market.languageCode,
    page: 1,
    pageSize: limit,
    offset: index * GAP_BLOCK_ROWS,
    // Rows of equal traffic keep one order, so no block loses or repeats a row.
    stableOrder: true,
  };
}

/** The rows block `index` asks for: a full block, or what is left of the wanted rows once the total is known. */
export function blockLimit(
  index: number,
  rowsPerDomain: number,
  total: number | null,
): number {
  if (index === 0) return GAP_BLOCK_ROWS;
  const wanted = Math.min(rowsPerDomain, total ?? rowsPerDomain);
  return Math.max(1, Math.min(GAP_BLOCK_ROWS, wanted - index * GAP_BLOCK_ROWS));
}

/** Blocks a domain needs in the worst case, before anything is known about it. */
export function worstCaseBlocks(rowsPerDomain: number): number {
  return Math.ceil(rowsPerDomain / GAP_BLOCK_ROWS);
}

/**
 * The blocks behind the first one, once the first is known, up to the wanted
 * rows and never beyond the total. The provider's total decides when it gave
 * one: a block with fewer usable rows than asked for is no proof that the list
 * ended, a row the reader could not use is left out of it. Without a total, a
 * short first block ends the list.
 */
export function remainingBlockIndices(
  rowsPerDomain: number,
  first: { rows: number; limit: number; total: number | null },
): number[] {
  if (first.total === null && first.rows < first.limit) return [];
  const wanted = Math.min(rowsPerDomain, first.total ?? rowsPerDomain);
  const count = Math.ceil(wanted / GAP_BLOCK_ROWS);
  return Array.from({ length: Math.max(0, count - 1) }, (_, i) => i + 1);
}

export type DomainLoad = {
  target: GapTarget;
  /** Outcomes by block index; a block that was never considered has none. */
  blocks: BlockOutcome[];
  /** Blocks the walk planned, 0 until the first block is known. */
  planned: number;
};

async function inPool<T>(
  items: readonly T[],
  size: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const item = items[next++]!;
      await work(item);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, () => lane()),
  );
}

/** Domains loaded side by side; the provider's request rate is the limit. */
const PARALLEL_DOMAINS = 4;

export async function loadGap(
  targets: readonly GapTarget[],
  rowsPerDomain: number,
  fetcher: BlockFetcher,
  options: { stopOnFailure: boolean },
): Promise<DomainLoad[]> {
  const loads: DomainLoad[] = targets.map((target) => ({
    target,
    blocks: [],
    planned: 0,
  }));
  const isOk = (load: DomainLoad) => load.blocks[0]?.kind === "ok";
  const first = async (load: DomainLoad) => {
    load.blocks[0] = await fetcher(
      load.target.host,
      0,
      blockLimit(0, rowsPerDomain, null),
    );
  };

  const [own, ...competitors] = loads;
  // 1. The own domain: nothing else is worth paying for without it.
  await first(own!);
  // 2. The competitors' first blocks.
  if (options.stopOnFailure && !isOk(own!)) {
    for (const load of competitors) {
      load.blocks[0] = { kind: "skipped", reason: "dependency" };
    }
  } else {
    await inPool(competitors, PARALLEL_DOMAINS, first);
  }
  // 3. The rest of every domain, one block after the other.
  await inPool(loads, PARALLEL_DOMAINS, async (load) => {
    const head = load.blocks[0];
    if (head?.kind !== "ok") return;
    const rest = remainingBlockIndices(rowsPerDomain, {
      rows: head.rows.length,
      limit: head.limit,
      total: head.total,
    });
    load.planned = 1 + rest.length;
    let broken = false;
    for (const index of rest) {
      if (broken && options.stopOnFailure) {
        load.blocks[index] = { kind: "skipped", reason: "dependency" };
        continue;
      }
      const outcome = await fetcher(
        load.target.host,
        index,
        blockLimit(index, rowsPerDomain, head.total),
      );
      load.blocks[index] = outcome;
      if (outcome.kind !== "ok") broken = true;
    }
  });
  return loads;
}

export type DomainSummary = {
  /** The usable list: the blocks from the start without a gap behind them. */
  rows: RankedKeywordItem[];
  status: "complete" | "partial" | "failed" | "not_loaded";
  loadedRows: number;
  totalRows: number | null;
  truncated: boolean;
  /** Blocks of the plan that are not in the usable list. */
  missingBlocks: number;
  /** The usable blocks show one state of the list; see `fromOneFetch`. */
  oneFetch: boolean;
  error?: ServiceError;
  /** Blocks a run still has to pay for to finish this domain, with their cost (peek mode). */
  missingUsd: { expectedUsd: number; maxUsd: number; units: number };
};

/** Longer than any run takes. */
const RUN_SPAN_MS = 60 * 60 * 1000;

/**
 * Blocks of different fetches are not one list: a keyword that moved from the
 * ranks of one block to those of another in between is in neither. They count
 * as one fetch when all are fresh or all past their cache time, and lie closer
 * than a cache lifetime less one run: a block is only fetched again after its
 * lifetime, so an old block next to a refreshed one is further apart than that,
 * also once both are old.
 */
function fromOneFetch(
  blocks: readonly Extract<BlockOutcome, { kind: "ok" }>[],
): boolean {
  if (blocks.length < 2) return true;
  if (new Set(blocks.map((block) => block.stale)).size > 1) return false;
  const times = blocks.map((block) => block.fetchedAt.getTime());
  const lifetimeMs = PROVIDER_FEATURES.competitor_research.ttlSeconds * 1000;
  return Math.max(...times) - Math.min(...times) < lifetimeMs - RUN_SPAN_MS;
}

/**
 * What a walk gives for one domain. The list is the prefix of blocks that are
 * all loaded: a block behind a missing one is paid and cached but left out
 * until the gap is filled, because a list with a hole would read as keywords
 * the domain does not rank for.
 */
export function summarizeDomain(
  load: DomainLoad,
  rowsPerDomain: number,
): DomainSummary {
  const head = load.blocks[0];
  const rows: RankedKeywordItem[] = [];
  let lastFull = true;
  const used: Extract<BlockOutcome, { kind: "ok" }>[] = [];
  /** Rows the loaded blocks asked for: where the list is covered up to. */
  let covered = 0;
  for (let index = 0; index < load.blocks.length; index += 1) {
    const block = load.blocks[index];
    if (block?.kind !== "ok") break;
    rows.push(...block.rows);
    used.push(block);
    covered += block.limit;
    lastFull = block.rows.length >= block.limit;
    // An older, shorter last block: whatever is stored behind it starts later.
    if (block.limit < GAP_BLOCK_ROWS) break;
  }
  const prefix = used.length;

  const firstError = load.blocks.find(
    (block): block is Extract<BlockOutcome, { kind: "error" }> =>
      block?.kind === "error",
  );
  const missingUsd = { expectedUsd: 0, maxUsd: 0, units: 0 };
  for (const block of load.blocks) {
    if (block?.kind === "missing") {
      missingUsd.expectedUsd += block.expectedUsd;
      missingUsd.maxUsd += block.maxUsd;
      missingUsd.units += 1;
    }
  }

  if (head?.kind !== "ok") {
    const blocksNeeded = worstCaseBlocks(rowsPerDomain);
    return {
      rows: [],
      status: head?.kind === "error" ? "failed" : "not_loaded",
      loadedRows: 0,
      totalRows: null,
      truncated: false,
      missingBlocks: blocksNeeded,
      oneFetch: true,
      ...(firstError ? { error: firstError.error } : {}),
      missingUsd,
    };
  }

  const planned = Math.max(load.planned, prefix);
  // The provider's total, when it gave one; else a short last block says the list ended.
  const totalRows = head.total ?? (lastFull ? null : rows.length);
  const complete = prefix >= planned;
  return {
    rows,
    status: complete ? "complete" : "partial",
    loadedRows: rows.length,
    totalRows,
    // Judged by the rows the blocks covered, not by the usable rows: a row the
    // reader left out of a block does not make a finished list look cut off.
    truncated: head.total !== null ? covered < head.total : lastFull,
    missingBlocks: planned - prefix,
    oneFetch: fromOneFetch(used),
    ...(firstError ? { error: firstError.error } : {}),
    missingUsd,
  };
}

// ------------------------------------------------------------------- fetchers

/** A read of the live cache: the block, or what it would cost. Never pays, writes no ledger entry. */
export function peekFetcher(
  ctx: ProviderCallContext,
  market: Market,
): BlockFetcher {
  return readFetcher(ctx, market, (params) =>
    fetchRankedKeywords.peek(ctx, params),
  );
}

/** A read of what was paid for, expired or not. Never use it to price a run. */
export function storedFetcher(
  ctx: ProviderCallContext,
  market: Market,
  projectId: number,
): BlockFetcher {
  const read = readFetcher(ctx, market, (params) =>
    fetchRankedKeywords.peek(ctx, params, { allowExpired: true }),
  );
  return async (host, index, limit) =>
    read(
      host,
      index,
      // The first block is always asked in full.
      index === 0
        ? limit
        : await storedLimit(
            projectId,
            blockParams(market, host, index, limit),
            limit,
          ),
    );
}

/**
 * The row count the block at this domain and offset is stored under. The last
 * block of a list is asked for what is left of the total, so after the total
 * moved (742, now 745) or for another row count the paid block has another
 * size than the one asked for. Of the stored ones: the newest that holds the
 * rows asked for, else the largest.
 */
async function storedLimit(
  projectId: number,
  params: RankedKeywordsParams,
  asked: number,
): Promise<number> {
  const { limit: _limit, ...request } = buildRankedKeywordsRequest(params);
  const stored = await providerCacheRepo.findStoredLimits(
    projectId,
    RANKED_KEYWORDS_PATH,
    request,
  );
  const holds = (limit: number) => Math.min(limit, asked);
  const best = stored.sort(
    (a, b) =>
      holds(b.limit) - holds(a.limit) ||
      b.fetchedAt.getTime() - a.fetchedAt.getTime(),
  )[0];
  return best?.limit ?? asked;
}

function readFetcher(
  ctx: ProviderCallContext,
  market: Market,
  read: (
    params: RankedKeywordsParams,
  ) => Promise<
    | ProviderCachedResult<RankedKeywordsAnswer>
    | ProviderStoredResult<RankedKeywordsAnswer>
    | null
  >,
): BlockFetcher {
  return async (host, index, limit) => {
    const params = blockParams(market, host, index, limit);
    const hit = await read(params);
    if (hit) {
      return {
        kind: "ok",
        rows: hit.data.rows,
        total: hit.data.total,
        limit,
        cached: true,
        costUsd: 0,
        fetchedAt: hit.fetchedAt,
        stale: hit.stale ?? false,
        answerKey: hit.answerKey,
      };
    }
    const price = domainResearchEstimate(limit);
    return {
      kind: "missing",
      limit,
      blocked: await fetchRankedKeywords.blocked(ctx, params),
      expectedUsd: price.expectedUsd,
      maxUsd: price.maxUsd,
    };
  };
}

/**
 * One running budget over every call of a run. A call holds its worst-case
 * price while it is in flight and settles to what it really cost, failed calls
 * included, so what the budget has spent is what the ledger holds for the run.
 */
export class RunBudget {
  spentUsd = 0;
  /** Set by an error that every further call would meet too. */
  halted = false;
  private heldUsd = 0;

  constructor(private readonly ceilingUsd: number | undefined) {}

  /** The call's ceiling and its settle step, or null when the worst case does not fit any more. */
  hold(worstUsd: number): {
    ceilingUsd: number | undefined;
    settle(actualUsd: number): void;
  } | null {
    if (
      this.ceilingUsd !== undefined &&
      this.spentUsd + this.heldUsd + worstUsd > this.ceilingUsd + 1e-9
    ) {
      return null;
    }
    const ceilingUsd =
      this.ceilingUsd === undefined
        ? undefined
        : this.ceilingUsd - this.spentUsd - this.heldUsd;
    this.heldUsd += worstUsd;
    let settled = false;
    return {
      ceilingUsd,
      settle: (actualUsd) => {
        if (settled) return;
        settled = true;
        this.heldUsd -= worstUsd;
        this.spentUsd += actualUsd;
      },
    };
  }
}

/** Errors that every further call of the run would meet as well. */
function isHaltingError(error: unknown): boolean {
  if (error instanceof SpendLimitReachedError) return true;
  if (error instanceof CostAboveMaxError) return true;
  return (
    error instanceof ProviderError &&
    (error.code === "provider_out_of_balance" ||
      error.code === "provider_rate_limited" ||
      error.code === "provider_not_configured")
  );
}

export function runFetcher(
  ctx: ProviderCallContext,
  market: Market,
  budget: RunBudget,
  amountsVisible: boolean,
): BlockFetcher {
  return async (host, index, limit) => {
    if (budget.halted) return { kind: "skipped", reason: "halted" };
    const params = blockParams(market, host, index, limit);
    let hold: ReturnType<RunBudget["hold"]> = null;
    try {
      // What this block would cost now: 0 when the cache holds it.
      const estimate = await fetchRankedKeywords.estimate(ctx, params);
      hold = budget.hold(estimate.maxUsd);
      if (!hold) return { kind: "skipped", reason: "budget" };
      const result = await fetchRankedKeywords(ctx, params, {
        maxCostUsd: hold.ceilingUsd,
      });
      hold.settle(result.costUsd);
      return {
        kind: "ok",
        rows: result.data.rows,
        total: result.data.total,
        limit,
        cached: result.cached,
        costUsd: result.costUsd,
        fetchedAt: result.fetchedAt,
        stale: false,
        answerKey: result.answerKey,
      };
    } catch (error) {
      // A failed call may still have been billed; the budget counts it.
      hold?.settle(error instanceof ProviderError ? (error.billedUsd ?? 0) : 0);
      if (isHaltingError(error)) budget.halted = true;
      const owner = forOwner(error, amountsVisible);
      if (owner instanceof ServiceError) return { kind: "error", error: owner };
      // Whatever else it is, the blocks paid so far must still be recorded and
      // shown: it ends the run here and says nothing about itself.
      log.error({ err: owner, host }, "unexpected error while loading a block");
      budget.halted = true;
      return {
        kind: "error",
        error: new ServiceError(500, "An unexpected error stopped the run", {
          code: "internal_error",
        }),
      };
    }
  };
}
