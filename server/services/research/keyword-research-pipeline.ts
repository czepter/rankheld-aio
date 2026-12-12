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
import { CostAboveMaxError, ProviderError } from "#server/services/provider/errors";
import { takeAdsLiveSlot } from "#server/services/provider/rate-limit";
import type {
  ProviderCachedResult,
  ProviderCallContext,
  ProviderCallEstimate,
  ProviderCallOptions,
  ProviderCallResult,
} from "#server/services/provider/types";
import { ADS_VOLUME_KEYWORDS_PER_CALL } from "~~/shared/utils/serp-cost-prices";
import {
  isWildcardSeed,
  mergeResearchRows,
  providerSeed,
  wildcardMatcher,
} from "~~/shared/utils/keyword-research";

import type { ResolvedSearch } from "./keyword-research-input";

/**
 * Turns a resolved search into rows. The same pipeline runs three ways, only
 * the executor differs:
 *
 *   run      calls the provider through the gateway (cache first, ledger, spend)
 *   peek     reads the cache only: reopening a search, export, kept metrics
 *   estimate peek, and what every missing answer would cost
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
    }
  | { kind: "missing"; estimate: ProviderCallEstimate }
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
  /** A Google Ads live request: one of 12 per minute for the whole account. */
  ads: boolean;
  run(options: ProviderCallOptions): Promise<ProviderCallResult<D>>;
  peek(): Promise<ProviderCachedResult<D> | null>;
  estimate(): Promise<ProviderCallEstimate>;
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
    estimate: () => fn.estimate(ctx, params),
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
      if (remaining !== undefined || s.ads) {
        const estimate = await s.estimate();
        const worst = estimate.cached ? 0 : estimate.maxUsd;
        if (remaining !== undefined) {
          if (worst > remaining + 1e-9) {
            throw new CostAboveMaxError(worst, Math.max(0, remaining));
          }
          callOptions = { maxCostUsd: remaining };
          remaining -= worst;
          held = worst;
        }
        // After the budget: a call the budget refuses must not use a slot.
        if (s.ads && !estimate.cached) await takeAdsLiveSlot();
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

export const peekExecutor: Executor = async (s) => {
  const hit = await s.peek();
  if (hit) {
    return {
      kind: "ok",
      data: hit.data,
      cached: true,
      costUsd: 0,
      fetchedAt: hit.fetchedAt,
      expiresAt: hit.expiresAt,
    };
  }
  return { kind: "missing", estimate: await s.estimate() };
};

/** A Google Ads row as a research row: no difficulty, no intent, no clickstream. */
function adsToRow(row: AdsKeywordRow): ProviderKeywordRow {
  return { ...row, difficulty: null, intent: null, clickstream: false };
}

export type SeedLocal = {
  outcomes: Outcome<AdsKeywordRow[]>[];
  byKeyword: Map<string, AdsKeywordRow>;
  /** Keywords the local call would carry when the rows are not known yet. */
  unknownKeywordCount: number | null;
};

export type SeedAssembly = {
  seed: string;
  /** Rows of the market's national (or, for `basic`, the picked) location. */
  rows: ProviderKeywordRow[];
  requested: number;
  /** The seed's list calls. */
  outcomes: Outcome<unknown>[];
  /** The local volume call of a city or region search; null for a country. */
  local: SeedLocal | null;
  /** A related call could still follow (only while an estimate cannot know). */
  relatedPossible: boolean;
  /** Every answer the rows depend on is known. */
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

async function assembleLocal(
  r: ResolvedSearch,
  exec: Executor,
  seed: string,
  rows: readonly ProviderKeywordRow[],
  state: { missing: boolean; failed: boolean },
): Promise<SeedLocal | null> {
  // Labs works per country; a city or region gets its own volume, CPC and
  // competition from Google Ads, one call per 1,000 keywords of this seed.
  if (r.market.coverage !== "full" || !r.market.isLocal) return null;
  if (state.missing) {
    // An estimate cannot know the rows yet: price the most a seed can carry.
    return {
      outcomes: [],
      byKeyword: new Map(),
      unknownKeywordCount: r.limit + (isWildcardSeed(seed) ? 0 : 1),
    };
  }
  // Nothing to look up: no call (a call for an empty seed would still cost).
  if (rows.length === 0) return null;
  if (state.failed) {
    // Part of the seed failed. Its rows are not final, so a local call would
    // be paid for a keyword set that changes with the retry. Local cells stay
    // empty, never the national values.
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
    };
  }
  const keywords = localVolumeKeywords(seed, rows);
  const steps: Step<AdsKeywordRow[]>[] = [];
  for (let i = 0; i < keywords.length; i += ADS_VOLUME_KEYWORDS_PER_CALL) {
    steps.push(
      step(
        r.ctx,
        fetchAdsSearchVolume,
        "localVolume",
        {
          keywords: keywords.slice(i, i + ADS_VOLUME_KEYWORDS_PER_CALL),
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
  return { outcomes, byKeyword, unknownKeywordCount: null };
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
  let rows: ProviderKeywordRow[] = [];
  let relatedPossible = false;
  let notice: string | undefined;

  if (market.coverage !== "full") {
    // Only the Google Ads fallback answers. It is asked in the picked market
    // itself, so a city's numbers are already local. A keyword the endpoint
    // refuses is not sent: it would fail without returning anything.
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
    if (wildcard || r.source === "phrase") {
      primary.push(step(ctx, fetchKeywordSuggestions, "suggestions", labs(limit)));
    } else if (r.source === "ideas") {
      primary.push(step(ctx, fetchKeywordIdeas, "ideas", labs(limit)));
    } else if (r.source === "related") {
      primary.push(step(ctx, fetchRelatedKeywords, "related", labs(limit)));
    } else {
      const [a, b] = halves(limit);
      primary.push(
        step(ctx, fetchKeywordSuggestions, "suggestions", labs(a)),
        step(ctx, fetchKeywordIdeas, "ideas", labs(b)),
      );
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
    (o): o is Extract<Outcome<unknown>, { kind: "error" }> => o.kind === "error",
  );
  const hasAnswer = outcomes.some((o) => o.kind === "ok");
  let error: ServiceError | undefined;
  if (failures.length > 0 && !hasAnswer) error = failures[0]!.error;
  else if (failures.length > 0) notice = notice ?? "partial";

  const local = await assembleLocal(r, exec, seed, rows, {
    missing: outcomes.some((o) => o.kind === "missing") || relatedPossible,
    failed: failures.length > 0,
  });

  const complete =
    outcomes.every((o) => o.kind !== "missing") &&
    !relatedPossible &&
    (local?.outcomes ?? []).every((o) => o.kind !== "missing") &&
    local?.unknownKeywordCount == null;

  return {
    seed,
    rows,
    requested: limit,
    outcomes,
    local,
    relatedPossible,
    complete,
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
      for (const row of outcome.data.rows) byKeyword.set(row.normalizedKeyword, row);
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
 * keyword, because that is the question the cache holds the answer to.
 */
export async function assemble(
  r: ResolvedSearch,
  exec: Executor,
  options: { onlySeed?: string } = {},
): Promise<Assembly> {
  const seeds =
    options.onlySeed === undefined
      ? r.seeds
      : r.seeds.filter((seed) => seed === options.onlySeed);
  const [assembled, overview] = await Promise.all([
    Promise.all(seeds.map((seed) => assembleSeed(r, exec, seed))),
    assembleOverview(r, exec),
  ]);
  return { seeds: assembled, overview };
}

/** Every answer the assembly depends on, in one list. */
export function allOutcomes(assembly: Assembly): Outcome<unknown>[] {
  return [
    ...assembly.seeds.flatMap(seedOutcomes),
    ...(assembly.overview ? [assembly.overview.outcome] : []),
  ];
}

export type AssemblyEstimate = {
  expectedUsd: number;
  maxUsd: number;
  units: number;
  assumptions: { key: string; params?: Record<string, string | number | boolean> }[];
};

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
  let expectedUsd = 0;
  let maxUsd = 0;
  let units = 0;
  const assumptions: AssemblyEstimate["assumptions"] = [];

  for (const outcome of allOutcomes(assembly)) {
    if (outcome.kind !== "missing") continue;
    expectedUsd += outcome.estimate.expectedUsd;
    maxUsd += outcome.estimate.maxUsd;
    units += outcome.estimate.units;
    assumptions.push(...outcome.estimate.assumptions);
  }

  const relatedSeeds = assembly.seeds.filter((seed) => seed.relatedPossible);
  if (relatedSeeds.length > 0) {
    const [half] = halves(r.limit);
    maxUsd += relatedSeeds.length * labsPriceUsd(half, r.clickstream);
    assumptions.push({
      key: "relatedMayFollow",
      params: { seeds: relatedSeeds.length },
    });
  }

  const localSeeds = assembly.seeds.filter((seed) => seed.local);
  if (localSeeds.length > 0) {
    assumptions.push({ key: "localVolume" });
    for (const seed of localSeeds) {
      const count = seed.local!.unknownKeywordCount;
      if (count === null) continue;
      const usd = adsVolumePriceUsd(count);
      expectedUsd += usd;
      maxUsd += usd;
      units += Math.ceil(count / ADS_VOLUME_KEYWORDS_PER_CALL);
    }
  }

  const seen = new Set<string>();
  return {
    expectedUsd,
    maxUsd,
    units,
    assumptions: assumptions.filter((a) => {
      const key = `${a.key}:${JSON.stringify(a.params ?? {})}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
  };
}
