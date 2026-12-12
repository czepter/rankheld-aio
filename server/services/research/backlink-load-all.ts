import { RunBudget } from "#server/services/backlinks/run-budget";
import {
  billedUsdOf,
  failureCode,
  translateBacklinkFailure,
} from "#server/services/backlinks/gate";
import {
  badRequest,
  shownUsd,
  type BacklinkResolved,
} from "#server/services/backlinks/input";
import { isOwnDomainOrBelow } from "#server/services/backlinks/own-domain";
import { backlinkEstimate } from "#server/services/provider/calls/backlinks-price";
import type { ProviderCallResult } from "#server/services/provider/types";
import type {
  BacklinkAnyTableInput,
  BacklinkDomainRow,
  BacklinkLinkRow,
  BacklinkPageRow,
  BacklinkExportTable,
  BacklinkLoadAllEstimate,
  BacklinkLoadStop,
} from "~~/shared/types/backlink-tables";
import { BACKLINK_EXPORT_TABLES } from "~~/shared/types/backlink-tables";
import { BACKLINK_PRICES } from "~~/shared/utils/backlink-prices";
import {
  BACKLINK_TABLE_LIMITS,
  type BacklinkTableName,
} from "~~/shared/utils/backlink-table-limits";
import { roundLedgerUsd } from "~~/shared/utils/cost-estimate";

import {
  prepareTable,
  type BacklinkTableData,
  type BacklinkTableRow,
  type PreparedTable,
  type TableWindow,
} from "./backlink-table-input";
import { recordTableSearch } from "./backlink-table-history";

/**
 * "Alle laden" (RANKH-55): the filtered set in blocks, each through the gateway
 * with the spend guard, up to 50,000 rows (the owner's cap, bounded by the
 * spend limit).
 *
 * - `maxCostUsd` is one running budget over all blocks and is checked against
 *   the worst case of the whole run before the first call. What each block is
 *   charged (a billed failure or a possibly billed timeout too) comes off it
 *   before the next, and matches the ledger.
 * - The plan counts a block the cache holds at 0 and the real call reads the
 *   cache first, so estimate and run agree. `cache: "refresh"` is never used.
 * - After a failed block nothing more is bought. The blocks already paid stay
 *   in the cache, and the run answers with the rows loaded so far.
 * - Links go past the provider's offset limit with `search_after_token`: block
 *   n+1 is the block n request plus the token block n returned, its own cache
 *   row. Planning and reading walk that chain through the cache. The other two
 *   tables stop at the offset limit and say so.
 */

export type BacklinkLoadAllInput = BacklinkAnyTableInput & {
  table?: BacklinkExportTable;
  /** The rows the user confirmed, usually the total of the loaded view. */
  rows?: number;
};

export type LoadAllPlan = {
  table: BacklinkExportTable;
  prepared: PreparedTable;
  /** Rows of one block; every block asks for all of them, so a chain of tokens stays one request shape. */
  blockRows: number;
  /** Rows the run reads. */
  rows: number;
  blocks: number;
  /** Blocks continue with the token of the one before. */
  chained: boolean;
  cut: boolean;
  cutReason: "row_cap" | "offset_limit" | null;
};

const MAX_ROWS_INPUT = 100_000_000;

function tableOf(table: BacklinkExportTable): BacklinkTableName {
  return table === "broken_pages" ? "pages" : table;
}

/**
 * Checks the run like a page request is checked, before any call: the table,
 * the view, the row count, and for the fix list that the target is the
 * project's own domain.
 */
export function resolveLoadAll(
  r: BacklinkResolved,
  input: BacklinkLoadAllInput,
): LoadAllPlan {
  const table = input.table ?? "links";
  if (!(BACKLINK_EXPORT_TABLES as readonly unknown[]).includes(table)) {
    throw badRequest("invalid_table", "Unknown table");
  }
  const rows = input.rows;
  if (
    typeof rows !== "number" ||
    !Number.isInteger(rows) ||
    rows < 1 ||
    rows > MAX_ROWS_INPUT
  ) {
    throw badRequest("invalid_rows", "The number of rows to load is required");
  }

  let prepared: PreparedTable;
  if (table === "broken_pages") {
    if (!isOwnDomainOrBelow(r.project, r.target.host)) {
      throw badRequest(
        "not_own_domain",
        "The fix list exists only for the project's own domain",
      );
    }
    // The fix list is always the top pages that the provider last saw as 4xx or 5xx, the most linked first.
    prepared = prepareTable(r, "pages", {
      ...input,
      filters: { onlyBroken: true },
      sort: { key: "backlinks", dir: "desc" },
    });
  } else {
    prepared = prepareTable(r, table, input);
  }

  const blockRows = BACKLINK_TABLE_LIMITS.blockRows[tableOf(table)];
  const chained = tableOf(table) === "links";
  const cap = BACKLINK_TABLE_LIMITS.loadAllMaxRows;
  // Offsets run to the limit; the last block that starts at or below it still reads a whole block.
  const reach = chained
    ? cap
    : (Math.floor(BACKLINK_TABLE_LIMITS.maxOffset / blockRows) + 1) * blockRows;
  const effective = Math.min(rows, cap, reach);
  const cut = rows > effective;
  return {
    table,
    prepared,
    blockRows,
    rows: effective,
    blocks: Math.ceil(effective / blockRows),
    chained,
    cut,
    cutReason: !cut ? null : rows > cap ? "row_cap" : "offset_limit",
  };
}

function windowAt(
  plan: LoadAllPlan,
  index: number,
  token: string | undefined,
): TableWindow {
  if (plan.chained && index > 0) {
    // The token stands for the position; the rest of the request is the first block's.
    return { offset: 0, limit: plan.blockRows, searchAfterToken: token };
  }
  return { offset: index * plan.blockRows, limit: plan.blockRows };
}

/**
 * The price of the whole run: every block, a cached one at 0. For a chain, a
 * cached block's token is read from the cache to look at the next one; after
 * the first block that is not cached the rest cannot be known and counts in
 * full.
 */
export async function estimateLoadAll(
  r: BacklinkResolved,
  plan: LoadAllPlan,
): Promise<BacklinkLoadAllEstimate> {
  let expected = 0;
  let max = 0;
  let cachedBlocks = 0;
  let held = false;
  let token: string | undefined;
  let tokenKnown = true;
  for (let index = 0; index < plan.blocks; index += 1) {
    if (plan.chained && index > 0 && (!tokenKnown || token === undefined)) {
      const full = backlinkEstimate(plan.blockRows);
      expected += full.expectedUsd;
      max += full.maxUsd;
      tokenKnown = false;
      continue;
    }
    const window = windowAt(plan, index, token);
    const estimate = await plan.prepared.estimate(r.ctx, window);
    expected += estimate.expectedUsd;
    max += estimate.maxUsd;
    if (estimate.cached) {
      cachedBlocks += 1;
      if (plan.chained) {
        const hit = await plan.prepared.peek(r.ctx, window);
        token = hit?.data.nextToken ?? undefined;
        tokenKnown = hit !== null;
      }
    } else {
      tokenKnown = false;
      // A retry held back after a billed failure is not sent: say so.
      held ||= await plan.prepared.blocked(r.ctx, window);
    }
  }
  return {
    expectedUsd: roundLedgerUsd(expected),
    maxUsd: roundLedgerUsd(max),
    units: plan.blocks - cachedBlocks,
    assumptions: [
      {
        key: "backlinkBlocks",
        params: { blocks: plan.blocks, rows: plan.rows },
      },
      ...(held ? [{ key: "retryBlocked" as const }] : []),
    ],
    pricesAsOf: BACKLINK_PRICES.asOf,
    cached: cachedBlocks === plan.blocks,
    table: plan.table,
    rows: plan.rows,
    blocks: plan.blocks,
    cachedBlocks,
    cut: plan.cut,
    cutReason: plan.cutReason,
  };
}

export type LoadAllRun = {
  table: BacklinkExportTable;
  rows: BacklinkTableRow[];
  /** Rows the filter matches at the provider; null when no block said. */
  total: number | null;
  blocksPlanned: number;
  blocksDone: number;
  /** Every block read, nothing missing for the rows the run set out to read. */
  complete: boolean;
  /** The filtered set is larger than the run reads (cap or offset limit). */
  cut: boolean;
  cutReason: "row_cap" | "offset_limit" | null;
  /** Rows of the filtered set the run did not read; null when the total is unknown. */
  missing: number | null;
  stop: BacklinkLoadStop | null;
  /** What the run was charged, failed billed blocks included; null where owners may not see amounts. */
  costUsd: number | null;
  searchCuid: string | null;
  /** When the oldest block of the run was fetched; null without a block. */
  fetchedAt: Date | null;
};

/**
 * What makes a row the same row in two blocks; null when that cannot be told
 * (a missing or cut address), and such a row is always kept.
 */
function rowKey(plan: LoadAllPlan, row: BacklinkTableRow): string | null {
  if (plan.table === "referring_domains") {
    return (row as BacklinkDomainRow).domain;
  }
  if (plan.table !== "links") {
    const page = row as BacklinkPageRow;
    return page.urlCut ? null : page.url;
  }
  const link = row as BacklinkLinkRow;
  const { mode, sourceDomain, sourceRootDomain } = plan.prepared;
  if (
    mode === "one_per_domain" &&
    sourceDomain === null &&
    sourceRootDomain === null
  ) {
    return link.sourceDomain;
  }
  if (link.sourceUrl === null || link.sourceUrlCut || link.targetUrlCut) {
    return null;
  }
  return JSON.stringify([
    link.sourceUrl,
    link.targetUrl,
    link.anchor,
    link.nofollow,
    link.rel,
    link.firstSeen,
  ]);
}

export type LoadAllOptions = {
  maxCostUsd?: number;
  /** Whether nobody is waiting for the answer any more. */
  clientGone?: () => boolean;
};

/**
 * Reads the blocks one after the other. The whole run must fit in `maxCostUsd`
 * before the first call (422 `cost_above_max`, nothing sent). A failure stops
 * the run: the rows loaded so far are returned with `stop`, unless no block
 * loaded at all, which throws that failure. It also stops when the client has
 * gone (`client_gone`; the paid blocks stay in the cache) and when a block
 * comes back empty before the end (`empty_block`).
 *
 * A row a later block repeats is dropped, and `total` is the highest count any
 * block named (a later block may count only what is left, or nothing), so
 * `missing` is what the file really lacks.
 */
export async function runLoadAll(
  r: BacklinkResolved,
  plan: LoadAllPlan,
  options: LoadAllOptions = {},
): Promise<LoadAllRun> {
  const budget = new RunBudget(options.maxCostUsd);
  if (options.maxCostUsd !== undefined) {
    budget.assertCovers((await estimateLoadAll(r, plan)).maxUsd);
  }

  const rows: BacklinkTableRow[] = [];
  const seen = new Set<string>();
  /** Rows the blocks held, repeats included. */
  let received = 0;
  let total: number | null = null;
  let token: string | undefined;
  let blocksDone = 0;
  let stop: BacklinkLoadStop | null = null;
  let failure: unknown = null;
  let finished = false;
  let oldest: Date | null = null;

  for (let index = 0; index < plan.blocks && !finished; index += 1) {
    if (options.clientGone?.()) {
      stop = { code: "client_gone", block: index + 1 };
      break;
    }
    if (plan.chained && index > 0 && token === undefined) {
      // The provider sent no token for the next block: nothing safe to continue with.
      stop = { code: "no_next_token", block: index + 1 };
      break;
    }
    let result: ProviderCallResult<BacklinkTableData>;
    try {
      result = await plan.prepared.call(r.ctx, windowAt(plan, index, token), {
        maxCostUsd: budget.remaining(),
      });
      budget.add(result.costUsd);
      if (oldest === null || result.fetchedAt < oldest) {
        oldest = result.fetchedAt;
      }
    } catch (error) {
      // A billed failure and a possibly billed timeout count; nothing more is bought.
      budget.add(billedUsdOf(error));
      failure = translateBacklinkFailure(error);
      stop = { code: failureCode(failure), block: index + 1 };
      break;
    }
    const block = result.data.rows;
    if (result.data.total !== null) {
      total = Math.max(total ?? 0, result.data.total);
    }
    // An empty block is asked for only while rows are still expected.
    if (block.length === 0 && (index > 0 || (total ?? 0) > 0)) {
      stop = { code: "empty_block", block: index + 1 };
      break;
    }
    blocksDone += 1;
    const keys = block.map((row) => rowKey(plan, row));
    rows.push(
      ...block.filter((_, i) => keys[i] === null || !seen.has(keys[i]!)),
    );
    for (const key of keys) if (key !== null) seen.add(key);
    received += block.length;
    token = result.data.nextToken ?? undefined;
    if (block.length < plan.blockRows) finished = true;
    if (total !== null && received >= total) finished = true;
    if (received >= plan.rows) finished = true;
  }

  // The blocks are not linked to the search: the user has the file, and they
  // would push the pages they can open out of the search's kept answers.
  const searchCuid =
    budget.total > 0 || rows.length > 0
      ? await recordTableSearch(r, plan.prepared, { costUsd: budget.total })
      : null;
  if (rows.length === 0 && failure !== null) throw failure;

  // Every paid row is kept, past the number confirmed, up to the cap of an export.
  const kept = rows.slice(0, BACKLINK_TABLE_LIMITS.loadAllMaxRows);
  const missing = total === null ? null : Math.max(0, total - kept.length);
  const cut = plan.cut && missing !== 0;
  return {
    table: plan.table,
    rows: kept,
    total,
    blocksPlanned: plan.blocks,
    blocksDone,
    complete: stop === null && !cut && (missing ?? 0) === 0,
    cut,
    cutReason: cut ? plan.cutReason : null,
    missing,
    stop,
    costUsd: shownUsd(r, budget.total),
    searchCuid,
    fetchedAt: oldest,
  };
}
