import {
  BE_SURE_DEADLINE_MS,
  BE_SURE_GAP_MS,
  BE_SURE_LAST_DISPATCH_MS,
  BE_SURE_MAX_QUERIES,
  BE_SURE_TICK_MS,
  BE_SURE_TOLERANCE,
} from "./serp-measure-mode";

/**
 * The decision logic of a "be sure" chain as pure functions: a chain is the
 * sequence of queries from which one measurement of a unit and day is taken.
 * The stored measurement is always one query that really happened, never a
 * computed mix, because `serp_rankings.items` is a whole result list shared by
 * every project tracking the unit.
 */

export type ChainQueryStatus =
  "pending" | "ok" | "partial" | "empty" | "failed";

export type ChainOutcome =
  | "agreed"
  | "median"
  | "unresolved"
  | "single"
  | "degraded"
  | "no_result"
  | "not_started";

export type ChainStopReason =
  "completed" | "deadline" | "budget" | "mode_changed";

/** Rank per domain; `null` means the domain was not in the fetched results. */
export type ChainPositions = Record<string, number | null>;

export type ChainQueryView = {
  seq: number;
  status: ChainQueryStatus;
  dispatchedAt: Date;
  positions: ChainPositions | null;
  depthFetched: number | null;
};

export type ChainDecision =
  | { kind: "wait"; nextCheckAt: Date }
  | { kind: "dispatch"; seq: number; nextCheckAt: Date }
  | {
      kind: "finalize";
      outcome: ChainOutcome;
      stopReason: ChainStopReason;
      finalSeq: number | null;
    };

type Sample = ChainQueryView & { positions: ChainPositions };

const rankOf = (sample: Sample, domain: string, depth: number): number =>
  sample.positions[domain] ?? depth + 1;

const hasDomain = (sample: Sample, domain: string): boolean =>
  domain in sample.positions;

function usableSamples(queries: readonly ChainQueryView[]): Sample[] {
  return queries.filter(
    (query): query is Sample =>
      query.status === "ok" && query.positions !== null,
  );
}

function sharedDomains(
  a: Sample,
  b: Sample,
  domains: readonly string[],
): string[] {
  return domains.filter(
    (domain) => hasDomain(a, domain) && hasDomain(b, domain),
  );
}

/** Sum of per-domain gaps, or null when the two queries do not agree. */
function agreementGap(
  a: Sample,
  b: Sample,
  domains: readonly string[],
  depth: number,
): number | null {
  const shared = sharedDomains(a, b, domains);
  if (shared.length === 0) return null;
  let total = 0;
  for (const domain of shared) {
    const gap = Math.abs(rankOf(a, domain, depth) - rankOf(b, domain, depth));
    if (gap > BE_SURE_TOLERANCE) return null;
    total += gap;
  }
  return total;
}

/** Smaller position sum wins, the earlier query on a tie. */
function betterOfPair(
  a: Sample,
  b: Sample,
  domains: readonly string[],
  depth: number,
): Sample {
  const shared = sharedDomains(a, b, domains);
  const sum = (sample: Sample) =>
    shared.reduce((total, domain) => total + rankOf(sample, domain, depth), 0);
  const [earlier, later] = a.seq <= b.seq ? [a, b] : [b, a];
  return sum(later) < sum(earlier) ? later : earlier;
}

/** The query closest to the per-domain median, the earlier one on a tie. */
function closestToMedian(
  samples: readonly Sample[],
  domains: readonly string[],
  depth: number,
): Sample {
  const medians = new Map<string, number>();
  for (const domain of domains) {
    const ranks = samples
      .filter((sample) => hasDomain(sample, domain))
      .map((sample) => rankOf(sample, domain, depth))
      .sort((a, b) => a - b);
    if (ranks.length > 0) {
      medians.set(domain, ranks[Math.floor((ranks.length - 1) / 2)]!);
    }
  }
  const distance = (sample: Sample) => {
    let total = 0;
    for (const [domain, median] of medians) {
      if (hasDomain(sample, domain)) {
        total += Math.abs(rankOf(sample, domain, depth) - median);
      }
    }
    return total;
  };
  return [...samples]
    .sort((a, b) => a.seq - b.seq)
    .reduce((best, sample) =>
      distance(sample) < distance(best) ? sample : best,
    );
}

/** The agreeing pair's result, or null when no two samples agree. */
function agreedFinalSeq(
  samples: readonly Sample[],
  domains: readonly string[],
  depth: number,
): number | null {
  const pairs: { a: Sample; b: Sample; gap: number }[] = [];
  for (let i = 0; i < samples.length; i += 1) {
    for (let j = i + 1; j < samples.length; j += 1) {
      const gap = agreementGap(samples[i]!, samples[j]!, domains, depth);
      if (gap !== null) pairs.push({ a: samples[i]!, b: samples[j]!, gap });
    }
  }
  if (pairs.length === 0) return null;

  const smallest = Math.min(...pairs.map((pair) => pair.gap));
  const best = pairs.filter((pair) => pair.gap === smallest);
  if (best.length > 1) return closestToMedian(samples, domains, depth).seq;
  return betterOfPair(best[0]!.a, best[0]!.b, domains, depth).seq;
}

/** What the queries at hand yield when no agreeing pair exists. */
function resultFromAvailable(
  queries: readonly ChainQueryView[],
  samples: readonly Sample[],
  domains: readonly string[],
  depth: number,
): { outcome: ChainOutcome; finalSeq: number | null } {
  if (samples.length >= BE_SURE_MAX_QUERIES) {
    return {
      outcome: "median",
      finalSeq: closestToMedian(samples, domains, depth).seq,
    };
  }
  if (samples.length === 2) {
    return {
      outcome: "unresolved",
      finalSeq: betterOfPair(samples[0]!, samples[1]!, domains, depth).seq,
    };
  }
  if (samples.length === 1) {
    return { outcome: "single", finalSeq: samples[0]!.seq };
  }
  const partials = queries
    .filter((query) => query.status === "partial")
    .sort(
      (a, b) => (b.depthFetched ?? 0) - (a.depthFetched ?? 0) || a.seq - b.seq,
    );
  if (partials.length > 0) {
    return { outcome: "degraded", finalSeq: partials[0]!.seq };
  }
  return { outcome: "no_result", finalSeq: null };
}

/**
 * Next step of a chain. Used both when a result arrives (where a `dispatch` or
 * `wait` answer is ignored, only the tick sends) and by the tick.
 */
export function decideChainStep(input: {
  queries: readonly ChainQueryView[];
  domains: readonly string[];
  depth: number;
  startedAt: Date;
  now: Date;
  stillBeSure: boolean;
}): ChainDecision {
  const { domains, depth, startedAt, now, stillBeSure } = input;
  const queries = [...input.queries].sort((a, b) => a.seq - b.seq);
  const samples = usableSamples(queries);
  const open = queries.filter((query) => query.status === "pending");
  const sent = queries.length;
  const nowMs = now.getTime();
  const deadlineMs = startedAt.getTime() + BE_SURE_DEADLINE_MS;

  const finalize = (stopReason: ChainStopReason): ChainDecision => ({
    kind: "finalize",
    stopReason,
    ...resultFromAvailable(queries, samples, domains, depth),
  });
  const waitUntil = (ms: number): ChainDecision => ({
    kind: "wait",
    nextCheckAt: new Date(Math.min(ms, deadlineMs)),
  });
  const pollAgain = () => waitUntil(nowMs + BE_SURE_TICK_MS);

  const agreedSeq = agreedFinalSeq(samples, domains, depth);
  if (agreedSeq !== null) {
    return {
      kind: "finalize",
      outcome: "agreed",
      stopReason: "completed",
      finalSeq: agreedSeq,
    };
  }

  if (sent >= BE_SURE_MAX_QUERIES && open.length === 0) {
    return finalize(
      samples.length >= BE_SURE_MAX_QUERIES ? "completed" : "budget",
    );
  }

  if (nowMs >= deadlineMs) return finalize("deadline");

  if (!stillBeSure) {
    return samples.length > 0 ? finalize("mode_changed") : pollAgain();
  }

  const sendingAllowed =
    sent < BE_SURE_MAX_QUERIES &&
    nowMs < startedAt.getTime() + BE_SURE_LAST_DISPATCH_MS;

  if (sendingAllowed) {
    const anyUnusable = queries.some(
      (query) => query.status !== "pending" && query.status !== "ok",
    );
    const wantsNext = sent === 1 || open.length === 0 || anyUnusable;
    if (!wantsNext) return pollAgain();

    const gapDueMs = queries[sent - 1]!.dispatchedAt.getTime() + BE_SURE_GAP_MS;
    if (nowMs < gapDueMs) return waitUntil(gapDueMs);

    const nextSeq = sent + 1;
    const nextCheckMs =
      nextSeq < BE_SURE_MAX_QUERIES
        ? nowMs + BE_SURE_GAP_MS
        : nowMs + BE_SURE_TICK_MS;
    return {
      kind: "dispatch",
      seq: nextSeq,
      nextCheckAt: new Date(Math.min(nextCheckMs, deadlineMs)),
    };
  }

  // Past the last dispatch, or all queries sent: only an open query can still
  // change the result.
  return open.length > 0 ? pollAgain() : finalize("deadline");
}

const CHAIN_TAG_SUFFIX = /:mq(\d+)$/;

// No `m` or `g` flag: `$` must mean end of string, and `test` must stay stateless.
const RANKHELD_SERP_TAG = /^[^:|]+:\d+(?::mq\d+)?$/;

/**
 * Whether a tag has the form Rankheld posts, on the single-query path or as a
 * chain query. A filter against other tools on the shared provider account,
 * not authentication.
 */
export function isRankheldSerpTag(tag: string): boolean {
  return RANKHELD_SERP_TAG.test(tag);
}

/** Reconciliation tag of a chain query: `${runCuid}:${unitId}:mq${queryId}`. */
export function buildChainQueryTag(
  runCuid: string,
  serpKeywordId: number,
  queryId: number,
): string {
  return `${runCuid}:${serpKeywordId}:mq${queryId}`;
}

/** The query id carried by a tag, or null for a tag of the single-query path. */
export function chainQueryIdFromTag(tag: string): number | null {
  const match = CHAIN_TAG_SUFFIX.exec(tag);
  return match ? Number(match[1]) : null;
}
