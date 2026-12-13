import { ServiceError } from "#server/services/errors";
import {
  fetchAdsKeywordIdeas,
  fetchAdsSearchVolume,
  fetchKeywordIdeas,
  fetchKeywordOverview,
  fetchKeywordSuggestions,
  fetchRelatedKeywords,
} from "#server/services/provider/calls/keyword-research";
import {
  adsAcceptsKeyword,
  adsVolumePriceUsd,
  keywordWithinLimits,
  labsPriceUsd,
} from "#server/services/provider/calls/keyword-research-price";
import type {
  AdsKeywordRow,
  KeywordListAnswer,
  ProviderKeywordRow,
} from "#server/services/provider/calls/keyword-research-parse";
import type { ProviderCallFunction } from "#server/services/provider/calls";
import {
  CostAboveMaxError,
  ProviderError,
} from "#server/services/provider/errors";
import type {
  ProviderCachedResult,
  ProviderCallContext,
  ProviderCallEstimate,
  ProviderCallOptions,
  ProviderCallResult,
  ProviderStoredResult,
} from "#server/services/provider/types";
import { ADS_VOLUME_KEYWORDS_PER_CALL } from "~~/shared/utils/serp-cost-prices";
import {
  isWildcardSeed,
  mergeResearchRows,
  providerSeed,
  wildcardMatcher,
} from "~~/shared/utils/keyword-research";

import type { CostEstimate } from "~~/shared/utils/cost-estimate";
import type {
  KeywordResearchCostRow,
  KeywordResearchList,
} from "~~/shared/types/keyword-research";

import type { ResolvedSearch } from "./keyword-research-input";

/**
 * Turns a resolved search into rows. The same pipeline runs three ways, only
 * the executor differs:
 *
 *   run      calls the provider through the gateway (cache first, ledger, spend)
 *   stored   reads what was paid for, expired or not: reopening a search,
 *            export, kept metrics
 *   estimate reads the live cache only, and what every missing answer would cost
 *
 * Nothing here knows which one it is running in, so a reopened search can only
 * ever show what a paid run produced.
 *
 * Every seed stands on its own: its list calls, and for a city its local
 * volume call, are keyed by that seed alone. A seed that failed can therefore
 * be searched again without buying the others a second time, and a seed can be
 * reopened or exported while another one has no answer.
 */

/** `auto` adds a related-keywords call when fewer rows than this come back. */
export const AUTO_RELATED_THRESHOLD = 5;

export type Outcome<D> =
  | {
      kind: "ok";
      data: D;
      cached: boolean;
      costUsd: number;
      fetchedAt: Date;
      expiresAt: Date | null;
      /** Past its cache time; only `storedExecutor` finds such an answer. */
      stale: boolean;
      /** Key of the stored answer, to keep it readable under the search. */
      answerKey: string | null;
    }
  | {
      kind: "missing";
      estimate: ProviderCallEstimate;
      /**
       * An identical request may still be billed (it timed out or failed after
       * the provider may have charged). Asking again is refused for a few
       * minutes, so a retry buys nothing before then.
       */
      blocked: boolean;
    }
  | {
      kind: "error";
      error: ServiceError;
      /**
       * What the failed request may have cost. A billed failure costs money
       * although it returned nothing; the gateway books it, this makes it show.
       * The gateway's own estimate stands in when the provider's amount is not
       * known (a timeout).
       */
      billedUsd: number;
    };

export type Step<D> = {
  name: string;
  /**
   * A Google Ads live request. The request limit is taken by the call itself
   * (`withAdsLiveSlot`), so this only says what kind of call the step is.
   */
  ads: boolean;
  run(options: ProviderCallOptions): Promise<ProviderCallResult<D>>;
  peek(): Promise<ProviderCachedResult<D> | null>;
  /** The paid answer, expired or not; for showing it, never for a price. */
  stored(): Promise<ProviderStoredResult<D> | null>;
  estimate(): Promise<ProviderCallEstimate>;
  /** An identical request is still held after a possibly billed failure. */
  blocked(): Promise<boolean>;
};

export type Executor = <D>(step: Step<D>) => Promise<Outcome<D>>;

function step<P, D>(
  ctx: ProviderCallContext,
  fn: ProviderCallFunction<P, D>,
  name: string,
  params: P,
  ads = false,
): Step<D> {
  return {
    name,
    ads,
    run: (options) => fn(ctx, params, options),
    peek: () => fn.peek(ctx, params),
    stored: () => fn.peek(ctx, params, { allowExpired: true }),
    estimate: () => fn.estimate(ctx, params),
    blocked: () => fn.blocked(ctx, params),
  };
}

function refusedKeyword(): Outcome<never> {
  return {
    kind: "error",
    billedUsd: 0,
    error: new ServiceError(
      422,
      "The data provider does not accept this keyword",
      { code: "keyword_not_supported" },
    ),
  };
}

/**
 * Runs the steps against the provider. `maxCostUsd` is one budget for the whole
 * run, not a ceiling per call: every call reserves its worst case from what is
 * left, and gives back what it did not cost. A call that no longer fits fails
 * with `cost_above_max` and nothing is sent for it.
 */
export function runExecutor(options: { maxCostUsd?: number }): Executor {
  let remaining = options.maxCostUsd;
  return async (s) => {
    /** What this call holds back from the budget until it is settled. */
    let held = 0;
    try {
      let callOptions: ProviderCallOptions = {};
      if (remaining !== undefined) {
        const estimate = await s.estimate();
        const worst = estimate.cached ? 0 : estimate.maxUsd;
        if (worst > remaining + 1e-9) {
          throw new CostAboveMaxError(worst, Math.max(0, remaining));
        }
        callOptions = { maxCostUsd: remaining };
        remaining -= worst;
        held = worst;
      }
      const result = await s.run(callOptions);
      if (remaining !== undefined) remaining += held - result.costUsd;
      return {
        kind: "ok",
        data: result.data,
        cached: result.cached,
        costUsd: result.costUsd,
        fetchedAt: result.fetchedAt,
        expiresAt: null,
        stale: false,
        answerKey: result.answerKey,
      };
    } catch (error) {
      // A failed call is that seed's failure; the other seeds go on.
      if (!(error instanceof ServiceError)) throw error;
      let billedUsd = 0;
      if (error instanceof ProviderError && error.possiblyBilled) {
        // The amount the provider billed when it said so, else the price the
        // gateway booked for the request.
        billedUsd = error.billedUsd ?? (await s.estimate()).expectedUsd;
      }
      if (remaining !== undefined) remaining += held - billedUsd;
      return { kind: "error", error, billedUsd };
    }
  };
}

async function readOutcome<D>(
  s: Step<D>,
  hit: ProviderCachedResult<D> | ProviderStoredResult<D> | null,
): Promise<Outcome<D>> {
  if (hit) {
    return {
      kind: "ok",
      data: hit.data,
      cached: true,
      costUsd: 0,
      fetchedAt: hit.fetchedAt,
      expiresAt: hit.expiresAt,
      stale: hit.stale ?? false,
      answerKey: hit.answerKey,
    };
  }
  return {
    kind: "missing",
    estimate: await s.estimate(),
    blocked: await s.blocked(),
  };
}

/** What a run would be served for free; an expired answer counts as missing. */
export const peekExecutor: Executor = async (s) =>
  readOutcome(s, await s.peek());

/** What was paid for, expired or not. Never use it to price anything. */
export const storedExecutor: Executor = async (s) =>
  readOutcome(s, await s.stored());

/** A Google Ads row as a research row: no difficulty, no intent, no clickstream. */
function adsToRow(row: AdsKeywordRow): ProviderKeywordRow {
  return { ...row, difficulty: null, intent: null, clickstream: false };
}

export type SeedLocal = {
  /** The calls of the local batch this seed belongs to, shared with its batchmates. */
  outcomes: Outcome<AdsKeywordRow[]>[];
  byKeyword: Map<string, AdsKeywordRow>;
  /**
   * Keywords this seed would add to a local batch that is not bought yet and
   * whose calls the cache cannot answer (an estimate); null otherwise.
   */
  unknownKeywordCount: number | null;
  /**
   * The seeds whose keywords one local batch carries, this one included, in
   * order; empty when this seed is not part of a batch.
   */
  batchSeeds: string[];
};

export type SeedAssembly = {
  seed: string;
  /** Rows of the market's national (or, for `basic`, the picked) location. */
  rows: ProviderKeywordRow[];
  requested: number;
  /** The seed's list calls. */
  outcomes: Outcome<unknown>[];
  /** The list each of `outcomes` asked for, in the same order. */
  lists: KeywordResearchList[];
  /** The local volume call of a city or region search; null for a country. */
  local: SeedLocal | null;
  /** A related call could still follow (only while an estimate cannot know). */
  relatedPossible: boolean;
  /** The seed's list calls are all answered (its rows are final). */
  primaryComplete: boolean;
  /** Every answer the rows depend on is known, local volumes included. */
  complete: boolean;
  notice?: string;
  error?: ServiceError;
};

export type Assembly = {
  seeds: SeedAssembly[];
  overview: {
    outcome: Outcome<unknown>;
    byKeyword: Map<string, ProviderKeywordRow>;
  } | null;
  /**
   * The local volume batches that were answered in full, as the seeds each
   * carries. Stored with the search so a reopen asks for the same batch.
   */
  localBatches: string[][];
};

function halves(limit: number): [number, number] {
  const first = Math.floor(limit / 2);
  return [first, limit - first];
}

/** All outcomes a seed's rows depend on: its list calls and its local call. */
export function seedOutcomes(seed: SeedAssembly): Outcome<unknown>[] {
  return [...seed.outcomes, ...(seed.local?.outcomes ?? [])];
}

/** The keywords a seed's local call carries: the seed itself and its rows. */
export function localVolumeKeywords(
  seed: string,
  rows: readonly ProviderKeywordRow[],
): string[] {
  const all = new Set<string>();
  if (!isWildcardSeed(seed)) all.add(seed);
  for (const row of rows) all.add(row.normalizedKeyword);
  return [...all].filter(adsAcceptsKeyword).sort();
}

/** Most keywords one local call carries (the provider's limit). */
const LOCAL_CHUNK = ADS_VOLUME_KEYWORDS_PER_CALL;

/** What a seed would put into a local batch, at most (its rows are not known). */
function worstLocalKeywords(r: ResolvedSearch, seed: string): number {
  return r.limit + (isWildcardSeed(seed) ? 0 : 1);
}

/** The local batch of a group of seeds: one call per 1,000 distinct keywords. */
async function runLocalBatch(
  r: ResolvedSearch,
  exec: Executor,
  group: SeedAssembly[],
): Promise<{
  outcomes: Outcome<AdsKeywordRow[]>[];
  byKeyword: Map<string, AdsKeywordRow>;
}> {
  const keywords = [
    ...new Set(group.flatMap((s) => localVolumeKeywords(s.seed, s.rows))),
  ].sort();
  const steps: Step<AdsKeywordRow[]>[] = [];
  for (let i = 0; i < keywords.length; i += LOCAL_CHUNK) {
    steps.push(
      step(
        r.ctx,
        fetchAdsSearchVolume,
        "localVolume",
        {
          keywords: keywords.slice(i, i + LOCAL_CHUNK),
          locationCode: r.market.locationCode,
          languageCode: r.market.languageCode,
        },
        true,
      ),
    );
  }
  const outcomes = await Promise.all(steps.map((s) => exec(s)));
  const byKeyword = new Map<string, AdsKeywordRow>();
  for (const outcome of outcomes) {
    if (outcome.kind !== "ok") continue;
    for (const row of outcome.data) byKeyword.set(row.normalizedKeyword, row);
  }
  return { outcomes, byKeyword };
}

function skippedLocal(): SeedLocal {
  // Part of the seed failed. Its rows are not final, so a local call would be
  // paid for a keyword set that changes with the retry. Local cells stay empty,
  // never the national values.
  return {
    outcomes: [
      {
        kind: "error",
        billedUsd: 0,
        error: new ServiceError(
          409,
          "Local volumes were not requested because part of this seed failed",
          { code: "local_volume_skipped" },
        ),
      },
    ],
    byKeyword: new Map(),
    unknownKeywordCount: null,
    batchSeeds: [],
  };
}

function localComplete(seed: SeedAssembly): boolean {
  return (
    seed.local === null ||
    (seed.local.unknownKeywordCount === null &&
      seed.local.outcomes.every((o) => o.kind !== "missing"))
  );
}

/**
 * The local volumes of a city or region search (Labs works per country; the
 * city's own volume, CPC and competition come from Google Ads). The whole
 * search shares its calls: the seeds that answered are one batch, one call per
 * 1,000 distinct keywords, not one call per seed.
 *
 * A batch that was answered in full is remembered with the search
 * (`stored`), so reopening and exporting ask for the very same call, and a
 * retry of a failed seed does not buy the others again: a stored batch is used
 * as it was while all its seeds still answer, and the seeds that were not in
 * one (the retried ones) form a new batch of their own.
 *
 * Seeds that cannot be batched yet stay out: a seed with a failed call buys
 * nothing and shows empty local cells, a seed without rows needs no call, and a
 * seed whose list answer is not known (an estimate) is priced at the most it
 * can carry, together with the seeds that join its batch.
 *
 * Fills `seed.local` and `seed.complete`; returns the batches answered in full.
 */
async function assembleLocalBatches(
  r: ResolvedSearch,
  exec: Executor,
  seeds: SeedAssembly[],
  stored: readonly string[][],
  overlap: boolean,
): Promise<string[][]> {
  if (r.market.coverage !== "full" || !r.market.isLocal) return [];

  const candidates: SeedAssembly[] = [];
  const unknown: SeedAssembly[] = [];
  for (const seed of seeds) {
    if (!seed.primaryComplete) {
      unknown.push(seed);
      seed.local = {
        outcomes: [],
        byKeyword: new Map(),
        unknownKeywordCount: worstLocalKeywords(r, seed.seed),
        batchSeeds: [],
      };
    } else if (seed.rows.length === 0) {
      seed.local = null;
    } else if (seed.outcomes.some((o) => o.kind === "error")) {
      seed.local = skippedLocal();
    } else {
      candidates.push(seed);
    }
  }

  // Stored batches whose seeds all still have rows, newest first. A run uses no
  // seed twice. A read (`overlap`) may take an older batch for the seeds no
  // newer one carries: asking it costs nothing, and after a refresh that failed
  // for one seed it is where that seed's local volumes are.
  const byName = new Map(candidates.map((seed) => [seed.seed, seed]));
  const taken = new Set<string>();
  /** `carried` shapes the call; `owners` are the seeds it answers. */
  type Group = { carried: SeedAssembly[]; owners: SeedAssembly[] };
  const groups: Group[] = [];
  for (const batch of stored) {
    if (batch.length === 0 || !batch.every((name) => byName.has(name)))
      continue;
    const owners = batch.filter((name) => !taken.has(name));
    if (owners.length === 0) continue;
    if (!overlap && owners.length < batch.length) continue;
    for (const name of owners) taken.add(name);
    groups.push({
      carried: batch.map((name) => byName.get(name)!),
      owners: owners.map((name) => byName.get(name)!),
    });
  }
  const rest = candidates.filter((seed) => !taken.has(seed.seed));
  if (rest.length > 0) {
    if (unknown.length > 0) {
      // The batch the unknown seeds will join cannot be read from the cache:
      // price what it would carry at most, once for all of them together.
      for (const seed of rest) {
        seed.local = {
          outcomes: [],
          byKeyword: new Map(),
          unknownKeywordCount: localVolumeKeywords(seed.seed, seed.rows).length,
          batchSeeds: [],
        };
      }
    } else {
      groups.push({ carried: rest, owners: rest });
    }
  }

  const recorded: string[][] = [];
  await Promise.all(
    groups.map(async ({ carried, owners }) => {
      const { outcomes, byKeyword } = await runLocalBatch(r, exec, carried);
      const batchSeeds = carried.map((seed) => seed.seed);
      for (const seed of owners) {
        seed.local = {
          outcomes,
          byKeyword,
          unknownKeywordCount: null,
          batchSeeds,
        };
      }
      if (outcomes.every((o) => o.kind === "ok")) recorded.push(batchSeeds);
    }),
  );

  for (const seed of seeds) {
    seed.complete = seed.primaryComplete && localComplete(seed);
  }
  return recorded;
}

async function assembleSeed(
  r: ResolvedSearch,
  exec: Executor,
  seed: string,
): Promise<SeedAssembly> {
  const keyword = providerSeed(seed);
  const wildcard = isWildcardSeed(seed);
  const { market, ctx, limit, clickstream } = r;
  const labs = (limitRows: number) => ({
    keyword,
    locationCode: market.nationalLocationCode,
    languageCode: market.languageCode,
    limit: limitRows,
    clickstream,
  });

  const outcomes: Outcome<unknown>[] = [];
  const lists: KeywordResearchList[] = [];
  let rows: ProviderKeywordRow[] = [];
  let relatedPossible = false;
  let notice: string | undefined;

  if (market.coverage !== "full") {
    // Only the Google Ads fallback answers. It is asked in the picked market
    // itself, so a city's numbers are already local. A keyword the endpoint
    // refuses is not sent: it would fail without returning anything.
    lists.push("adsIdeas");
    if (!adsAcceptsKeyword(keyword)) {
      outcomes.push(refusedKeyword());
    } else {
      const outcome = await exec(
        step(
          ctx,
          fetchAdsKeywordIdeas,
          "adsIdeas",
          {
            keyword,
            locationCode: market.locationCode,
            languageCode: market.languageCode,
          },
          true,
        ),
      );
      outcomes.push(outcome);
      if (outcome.kind === "ok") {
        rows = mergeResearchRows([outcome.data.map(adsToRow)], keyword);
      }
    }
  } else {
    const primary: Step<KeywordListAnswer>[] = [];
    const add = (list: KeywordResearchList, next: Step<KeywordListAnswer>) => {
      lists.push(list);
      primary.push(next);
    };
    const suggestions = (limitRows: number) =>
      step(ctx, fetchKeywordSuggestions, "suggestions", labs(limitRows));
    const ideas = (limitRows: number) =>
      step(ctx, fetchKeywordIdeas, "ideas", labs(limitRows));
    if (wildcard || r.source === "phrase") {
      add("phrase", suggestions(limit));
    } else if (r.source === "ideas") {
      add("ideas", ideas(limit));
    } else if (r.source === "related") {
      add("related", step(ctx, fetchRelatedKeywords, "related", labs(limit)));
    } else {
      const [a, b] = halves(limit);
      add("phrase", suggestions(a));
      add("ideas", ideas(b));
    }

    const results = await Promise.all(primary.map((s) => exec(s)));
    outcomes.push(...results);
    rows = mergeResearchRows(
      results.flatMap((o) => (o.kind === "ok" ? [o.data.rows] : [])),
      keyword,
    );

    const isAuto = !wildcard && r.source === "auto";
    if (isAuto) {
      // Related keywords fill a thin result. They are bought only when both
      // sources answered: after a failure the rows are not final, and a retry
      // would pay for the related call a second time.
      if (results.some((o) => o.kind === "error")) {
        // nothing more is bought for this seed
      } else if (results.some((o) => o.kind === "missing")) {
        relatedPossible = true;
      } else if (rows.length < AUTO_RELATED_THRESHOLD) {
        const [half] = halves(limit);
        const related = await exec(
          step(ctx, fetchRelatedKeywords, "related", labs(half)),
        );
        outcomes.push(related);
        lists.push("related");
        if (related.kind === "ok") {
          rows = mergeResearchRows([rows, related.data.rows], keyword);
        }
      }
    }
  }

  if (wildcard) {
    const matches = wildcardMatcher(seed);
    rows = rows.filter((row) => matches(row.keyword));
    // The provider knows no patterns: fewer rows than asked for can remain.
    if (rows.length < limit) notice = "wildcard_filtered";
  }
  rows = rows.slice(0, limit);

  const failures = outcomes.filter(
    (o): o is Extract<Outcome<unknown>, { kind: "error" }> =>
      o.kind === "error",
  );
  const hasAnswer = outcomes.some((o) => o.kind === "ok");
  let error: ServiceError | undefined;
  if (failures.length > 0 && !hasAnswer) error = failures[0]!.error;
  else if (failures.length > 0) notice = notice ?? "partial";

  // Local volumes follow once every seed's own answers are in
  // (`assembleLocalBatches`), because a batch spans the seeds.
  const primaryComplete =
    outcomes.every((o) => o.kind !== "missing") && !relatedPossible;
  // A read with some of the answers stored shows what they hold.
  if (hasAnswer && !primaryComplete) notice = notice ?? "partial";

  return {
    seed,
    rows,
    requested: limit,
    outcomes,
    lists,
    local: null,
    relatedPossible,
    primaryComplete,
    complete: primaryComplete,
    ...(notice ? { notice } : {}),
    ...(error ? { error } : {}),
  };
}

function overviewKeywords(r: ResolvedSearch): string[] {
  const accepts =
    r.market.coverage === "full" ? keywordWithinLimits : adsAcceptsKeyword;
  return r.seeds.filter((seed) => !isWildcardSeed(seed) && accepts(seed));
}

async function assembleOverview(
  r: ResolvedSearch,
  exec: Executor,
): Promise<Assembly["overview"]> {
  const keywords = overviewKeywords(r);
  if (keywords.length === 0) return null;
  const { market, ctx } = r;
  const byKeyword = new Map<string, ProviderKeywordRow>();
  if (market.coverage === "full") {
    const outcome = await exec(
      step(ctx, fetchKeywordOverview, "overview", {
        keywords,
        locationCode: market.nationalLocationCode,
        languageCode: market.languageCode,
        clickstream: r.clickstream,
      }),
    );
    if (outcome.kind === "ok") {
      for (const row of outcome.data.rows)
        byKeyword.set(row.normalizedKeyword, row);
    }
    return { outcome, byKeyword };
  }
  const outcome = await exec(
    step(
      ctx,
      fetchAdsSearchVolume,
      "adsOverview",
      {
        keywords,
        locationCode: market.locationCode,
        languageCode: market.languageCode,
      },
      true,
    ),
  );
  if (outcome.kind === "ok") {
    for (const row of outcome.data) {
      byKeyword.set(row.normalizedKeyword, adsToRow(row));
    }
  }
  return { outcome, byKeyword };
}

/**
 * Assembles the search. `onlySeed` limits the rows to one seed (export and kept
 * metrics need only their own); the overview call still carries every seed's
 * keyword, because that is the question the cache holds the answer to, and the
 * seed's local volumes come from the batch it was bought in (`localBatches`:
 * the batches the search stored), so the seeds of that batch are looked at too.
 */
export async function assemble(
  r: ResolvedSearch,
  exec: Executor,
  options: {
    onlySeed?: string;
    localBatches?: readonly string[][];
    /** A read that pays nothing may use overlapping stored batches. */
    overlapBatches?: boolean;
  } = {},
): Promise<Assembly> {
  // A stored batch counts only while every seed of it is still in the search.
  const stored = (options.localBatches ?? []).filter((batch) =>
    batch.every((name) => r.seeds.includes(name)),
  );
  let wanted = r.seeds;
  if (options.onlySeed !== undefined) {
    const mates = new Set([options.onlySeed]);
    for (const batch of stored) {
      if (batch.includes(options.onlySeed))
        for (const name of batch) mates.add(name);
    }
    wanted = r.seeds.filter((seed) => mates.has(seed));
  }
  const [assembled, overview] = await Promise.all([
    Promise.all(wanted.map((seed) => assembleSeed(r, exec, seed))),
    assembleOverview(r, exec),
  ]);
  const localBatches = await assembleLocalBatches(
    r,
    exec,
    assembled,
    stored,
    options.overlapBatches ?? false,
  );
  const seeds =
    options.onlySeed === undefined
      ? assembled
      : assembled.filter((seed) => seed.seed === options.onlySeed);
  return { seeds, overview, localBatches };
}

/**
 * Every answer the assembly depends on, in one list. The seeds of a local batch
 * share its calls, which count once.
 */
export function allOutcomes(assembly: Assembly): Outcome<unknown>[] {
  return [
    ...new Set([
      ...assembly.seeds.flatMap(seedOutcomes),
      ...(assembly.overview ? [assembly.overview.outcome] : []),
    ]),
  ];
}

/** An answer the seed needs is held after a possibly billed failure. */
export function seedBlocked(seed: SeedAssembly): boolean {
  return seedOutcomes(seed).some((o) => o.kind === "missing" && o.blocked);
}

export type AssemblyEstimate = {
  expectedUsd: number;
  maxUsd: number;
  units: number;
  assumptions: CostEstimate["assumptions"];
  /** Where the three figures above come from, line by line. */
  breakdown: KeywordResearchCostRow[];
};

type Price = { units: number; expectedUsd: number; maxUsd: number };

/** The price of the answers of one line that are still to buy. */
function priceOutcomes(outcomes: readonly Outcome<unknown>[]): Price {
  const price = { units: 0, expectedUsd: 0, maxUsd: 0 };
  for (const outcome of outcomes) {
    if (outcome.kind !== "missing") continue;
    price.units += outcome.estimate.units;
    price.expectedUsd += outcome.estimate.expectedUsd;
    price.maxUsd += outcome.estimate.maxUsd;
  }
  return price;
}

/** A line with nothing to buy whose every answer is there: from the cache. */
function fromCache(
  price: Price,
  outcomes: readonly Outcome<unknown>[],
): boolean {
  return price.units === 0 && outcomes.every((o) => o.kind === "ok");
}

/**
 * One line per seed, one for the figures of the searched terms and one for the
 * local volumes of a city. A line that neither costs anything nor comes from
 * the cache (a keyword the provider refuses) is left out.
 */
function breakdownOf(
  r: ResolvedSearch,
  assembly: Assembly,
): KeywordResearchCostRow[] {
  const rows: KeywordResearchCostRow[] = [];
  const add = (row: KeywordResearchCostRow) => {
    if (row.units > 0 || row.cached) rows.push(row);
  };

  for (const seed of assembly.seeds) {
    const price = priceOutcomes(seed.outcomes);
    if (seed.relatedPossible) {
      const [half] = halves(r.limit);
      price.maxUsd += labsPriceUsd(half, r.clickstream);
    }
    add({
      kind: "seed",
      seed: seed.seed,
      lists:
        price.units === 0
          ? seed.lists
          : seed.lists.filter((_, i) => seed.outcomes[i]!.kind === "missing"),
      ...price,
      cached: fromCache(price, seed.outcomes),
    });
  }

  if (assembly.overview) {
    const outcomes = [assembly.overview.outcome];
    const price = priceOutcomes(outcomes);
    add({
      kind: "overview",
      terms: overviewKeywords(r).length,
      ...price,
      cached: fromCache(price, outcomes),
    });
  }

  const localSeeds = assembly.seeds.filter((seed) => seed.local);
  if (localSeeds.length > 0) {
    // The seeds of a batch share its calls, which count once.
    const outcomes = [
      ...new Set(localSeeds.flatMap((seed) => seed.local!.outcomes)),
    ];
    const price = priceOutcomes(outcomes);
    // Seeds whose batch cannot be read yet are bought together: one call per
    // 1,000 keywords of all of them, not one per seed.
    const keywords = localSeeds.reduce(
      (sum, seed) => sum + (seed.local!.unknownKeywordCount ?? 0),
      0,
    );
    if (keywords > 0) {
      const usd = adsVolumePriceUsd(keywords);
      price.units += Math.ceil(keywords / ADS_VOLUME_KEYWORDS_PER_CALL);
      price.expectedUsd += usd;
      price.maxUsd += usd;
    }
    add({ kind: "local", ...price, cached: fromCache(price, outcomes) });
  }

  return rows;
}

/**
 * What a run would cost: every missing answer at its own price. Two things an
 * estimate cannot know before the answers exist are priced at their worst:
 * the related call `auto` adds when a seed returns few rows (max only), and
 * the local volume calls of a city search (the full number of rows).
 */
export function priceAssembly(
  r: ResolvedSearch,
  assembly: Assembly,
): AssemblyEstimate {
  const breakdown = breakdownOf(r, assembly);
  const total = (of: (row: KeywordResearchCostRow) => number) =>
    breakdown.reduce((sum, row) => sum + of(row), 0);
  const assumptions: AssemblyEstimate["assumptions"] = [];

  for (const outcome of allOutcomes(assembly)) {
    if (outcome.kind !== "missing") continue;
    assumptions.push(...outcome.estimate.assumptions);
  }

  const relatedSeeds = assembly.seeds.filter((seed) => seed.relatedPossible);
  if (relatedSeeds.length > 0) {
    assumptions.push({
      key: "relatedMayFollow",
      params: { seeds: relatedSeeds.length },
    });
  }

  if (assembly.seeds.some((seed) => seed.local)) {
    assumptions.push({ key: "localVolume" });
  }

  const blocked =
    assembly.seeds.some(seedBlocked) ||
    (assembly.overview?.outcome.kind === "missing" &&
      assembly.overview.outcome.blocked);
  if (blocked) assumptions.push({ key: "retryBlocked" });

  const seen = new Set<string>();
  return {
    expectedUsd: total((row) => row.expectedUsd!),
    maxUsd: total((row) => row.maxUsd!),
    units: total((row) => row.units),
    breakdown,
    assumptions: assumptions.filter((a) => {
      const key = `${a.key}:${JSON.stringify(a.params ?? {})}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
  };
}
