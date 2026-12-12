import { z } from "zod";

import { hasSerpOperator, serpTaskUsd } from "./serp-cost-estimate";
import { SERP_COST_PRICES_AS_OF } from "./serp-cost-prices";
import {
  maxCostUsdInput,
  roundLedgerUsd,
  type CostEstimate,
} from "./cost-estimate";

import type { SerpResultItem } from "../types/serp-rankings";

/**
 * Pure parts of the on-demand result page preview (RANKH-51): the task tag, the
 * fusion of several reads and the price. No I/O.
 *
 * A preview is its own object. Its provider tasks carry a tag that Rankheld's
 * measurement path can never accept: `rhpv|<previewCuid>|<seq>` has no colon, so
 * `isRankheldSerpTag` (`^[^:|]+:\d+$`) rejects it, and a preview task is never
 * written to `serp_task_log`. Both admission rules of RANKH-23 therefore refuse
 * it for a measurement.
 */

const PREVIEW_TAG_PREFIX = "rhpv";
// cuid2 ids are lower-case alphanumerics; `|` and `:` are impossible in them.
const PREVIEW_TAG = /^rhpv\|([a-z0-9]+)\|(\d{1,2})$/;

export function buildSerpPreviewTag(previewCuid: string, seq: number): string {
  return `${PREVIEW_TAG_PREFIX}|${previewCuid}|${seq}`;
}

export function parseSerpPreviewTag(
  tag: string,
): { previewCuid: string; seq: number } | null {
  const match = PREVIEW_TAG.exec(tag);
  if (!match) return null;
  return { previewCuid: match[1]!, seq: Number(match[2]) };
}

export function isSerpPreviewTag(tag: string): boolean {
  return PREVIEW_TAG.test(tag);
}

/** Depths a preview may ask for: the top 10 (one page) or the top 100. */
export const SERP_PREVIEW_DEPTHS = [10, 100] as const;
export type SerpPreviewDepth = (typeof SERP_PREVIEW_DEPTHS)[number];

export function isSerpPreviewDepth(value: unknown): value is SerpPreviewDepth {
  return value === 10 || value === 100;
}

/** Most reads one preview may fuse. The instance setting lowers it. */
export const SERP_PREVIEW_MAX_READS = 3;
/** Pending previews per project at the same time. */
export const SERP_PREVIEW_MAX_PENDING = 10;
/** Longest keyword a preview takes, as everywhere else. */
export const SERP_PREVIEW_MAX_KEYWORD_LENGTH = 200;
/** A posted read without an answer is fetched by id after this long ... */
export const SERP_PREVIEW_STALE_MS = 30 * 60 * 1000;
/** ... and given up on after this long. */
export const SERP_PREVIEW_GIVE_UP_MS = 6 * 60 * 60 * 1000;
/**
 * A preview that still waits for a read after this long closes with the reads
 * it has (`partial`). The slow read may still update it until the give-up time.
 */
export const SERP_PREVIEW_CLOSE_AFTER_MS = 60 * 60 * 1000;
/** A pending preview without a posted read is closed after this long: a crash left it behind. */
export const SERP_PREVIEW_ORPHAN_MS = 5 * 60 * 1000;
/** Most previews and reads one sweep run handles, so it cannot hold up rank tracking. */
export const SERP_PREVIEW_SWEEP_LIMIT = 25;
/** Previews older than this are deleted by `daily-maintenance`. */
export const SERP_PREVIEW_RETENTION_DAYS = 30;

/** What one read costs and what a whole preview costs, at most. No retry, so expected equals max. */
export function serpPreviewEstimate(params: {
  keyword: string;
  depth: number;
  reads: number;
}): CostEstimate {
  const perRead = serpTaskUsd({
    depth: params.depth,
    hasOperator: hasSerpOperator(params.keyword),
  });
  const total = roundLedgerUsd(perRead * params.reads);
  return {
    expectedUsd: total,
    maxUsd: total,
    units: params.reads,
    assumptions: [
      { key: "serpPreviewReads", params: { reads: params.reads } },
      { key: "depth", params: { depth: params.depth } },
      ...(hasSerpOperator(params.keyword) ? [{ key: "searchOperator" as const }] : []),
    ],
    pricesAsOf: SERP_COST_PRICES_AS_OF,
  };
}

/** One fused row: a domain with its best result of the reads it appeared in. */
export type FusedSerpRow = {
  rank: number;
  domain: string;
  url: string;
  title: string;
  description: string | null;
  /** In how many of the usable reads the domain appeared. */
  readsPresent: number;
  /** Its best organic rank in any single read. */
  bestRank: number;
};

const RRF_K = 60;

function domainKey(domain: string): string {
  return domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");
}

/**
 * Reciprocal rank fusion over the usable reads of one preview. Per domain,
 * `score = Σ 1 / (k + rank)` over the reads that contain it, using the domain's
 * best organic rank in each read; a read without the domain adds nothing. Rows
 * are ordered by score descending, then by best single rank, then by domain. One
 * row per domain, with URL and title from the read where the domain ranked best
 * (the earliest read on a tie). The output is cut to `depth` rows when given.
 *
 * A preview may show a computed mix, unlike a measurement: it is never stored
 * as history and never shared between projects.
 */
export function fuseSerpReads(
  reads: readonly (readonly SerpResultItem[])[],
  k: number = RRF_K,
  depth?: number,
  /** How a domain is keyed; the server passes the punycode-aware form. */
  keyOfDomain: (domain: string) => string = domainKey,
): FusedSerpRow[] {
  type Entry = {
    domain: string;
    score: number;
    present: number;
    best: SerpResultItem;
  };
  const byDomain = new Map<string, Entry>();
  for (const items of reads) {
    // The best organic row of each domain within this read.
    const bestInRead = new Map<string, SerpResultItem>();
    for (const item of items) {
      const key = keyOfDomain(item.domain);
      if (!key) continue;
      const known = bestInRead.get(key);
      if (!known || item.rank < known.rank) bestInRead.set(key, item);
    }
    for (const [key, item] of bestInRead) {
      const entry = byDomain.get(key);
      if (!entry) {
        byDomain.set(key, {
          domain: key,
          score: 1 / (k + item.rank),
          present: 1,
          best: item,
        });
        continue;
      }
      entry.score += 1 / (k + item.rank);
      entry.present += 1;
      // Strictly better only, so the earliest read wins a tie.
      if (item.rank < entry.best.rank) entry.best = item;
    }
  }

  const ordered = [...byDomain.values()].sort(
    (a, b) =>
      b.score - a.score ||
      a.best.rank - b.best.rank ||
      a.domain.localeCompare(b.domain),
  );
  const cut = depth === undefined ? ordered : ordered.slice(0, depth);
  return cut.map((entry, index) => ({
    rank: index + 1,
    domain: entry.domain,
    url: entry.best.url,
    title: entry.best.title,
    description: entry.best.description ?? null,
    readsPresent: entry.present,
    bestRank: entry.best.rank,
  }));
}

/** The state a preview closes in, from its reads. `null` while a read is still open. */
export type SerpPreviewState = "pending" | "done" | "partial" | "failed";

export type SerpPreviewReadState =
  "posted" | "ok" | "partial" | "empty" | "failed" | "abandoned";

export function isUsableReadState(state: SerpPreviewReadState): boolean {
  return state === "ok" || state === "partial";
}

/**
 * `pending` while a read is posted; then `done` (every read usable), `partial`
 * (at least one usable) or `failed` (none). With `waitedLongEnough` a read that
 * is still posted no longer holds the preview open and counts as not usable.
 */
export function closeSerpPreviewState(
  readStates: readonly SerpPreviewReadState[],
  options: { waitedLongEnough?: boolean } = {},
): SerpPreviewState {
  if (
    !options.waitedLongEnough &&
    readStates.some((state) => state === "posted")
  ) {
    return "pending";
  }
  const usable = readStates.filter(isUsableReadState).length;
  if (usable === 0) return "failed";
  return usable === readStates.length ? "done" : "partial";
}

/**
 * The body of `POST …/serp-previews/estimate` and `POST …/serp-previews`. Shape
 * only: the service validates the values (keyword length, market, depth, reads
 * against the instance maximum), so MCP callers get the same checks.
 */
export const SerpPreviewRequestSchema = z.object({
  keyword: z.string(),
  locationCode: z.number(),
  languageCode: z.string(),
  device: z.enum(["desktop", "mobile"]).optional(),
  depth: z.number().optional(),
  reads: z.number().optional(),
  maxCostUsd: maxCostUsdInput,
  refresh: z.boolean().optional(),
});
