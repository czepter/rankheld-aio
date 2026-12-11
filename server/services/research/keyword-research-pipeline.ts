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
  labsPriceUsd,
} from "#server/services/provider/calls/keyword-research-price";
import type {
  AdsKeywordRow,
  KeywordListAnswer,
  ProviderKeywordRow,
} from "#server/services/provider/calls/keyword-research-parse";
import type { ProviderCallFunction } from "#server/services/provider/calls";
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
  | { kind: "error"; error: ServiceError };

export type Step<D> = {
  name: string;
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
): Step<D> {
  return {
    name,
    run: (options) => fn(ctx, params, options),
    peek: () => fn.peek(ctx, params),
    estimate: () => fn.estimate(ctx, params),
  };
}

export function runExecutor(options: ProviderCallOptions): Executor {
  return async (s) => {
    try {
      const result = await s.run(options);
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
      if (error instanceof ServiceError) return { kind: "error", error };
      throw error;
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

/** A Google Ads row as a research row: no difficulty, no intent. */
function adsToRow(row: AdsKeywordRow): ProviderKeywordRow {
  return { ...row, difficulty: null, intent: null };
}

export type SeedAssembly = {
  seed: string;
  /** Rows of the market's national (or, for `basic`, the picked) location. */
  rows: ProviderKeywordRow[];
  requested: number;
  outcomes: Outcome<unknown>[];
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
  local: {
    outcomes: Outcome<AdsKeywordRow[]>[];
    byKeyword: Map<string, AdsKeywordRow>;
    /** Keywords a local call would carry when the rows are not known yet. */
    unknownKeywordCount: number | null;
  } | null;
};

function halves(limit: number): [number, number] {
  const first = Math.floor(limit / 2);
  return [first, limit - first];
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

  if (market.coverage === "basic") {
    // Only the Google Ads fallback answers. It is asked in the picked market
    // itself, so a city's numbers are already local.
    const outcome = await exec(
      step(ctx, fetchAdsKeywordIdeas, "adsIdeas", {
        keyword,
        locationCode: market.locationCode,
        languageCode: market.languageCode,
      }),
    );
    outcomes.push(outcome);
    if (outcome.kind === "ok") {
      rows = outcome.data
        .map(adsToRow)
        .sort((a, b) => (b.volume ?? -1) - (a.volume ?? -1));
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
      const known = results.every((o) => o.kind !== "missing");
      if (!known) {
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
  const complete = outcomes.every((o) => o.kind !== "missing") && !relatedPossible;
  const hasAnswer = outcomes.some((o) => o.kind === "ok");
  let error: ServiceError | undefined;
  if (failures.length > 0 && !hasAnswer) error = failures[0]!.error;
  else if (failures.length > 0) notice = notice ?? "partial";

  return {
    seed,
    rows,
    requested: limit,
    outcomes,
    relatedPossible,
    complete,
    ...(notice ? { notice } : {}),
    ...(error ? { error } : {}),
  };
}

function overviewKeywords(r: ResolvedSearch): string[] {
  return r.seeds.filter((seed) => !isWildcardSeed(seed));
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
    step(ctx, fetchAdsSearchVolume, "adsOverview", {
      keywords,
      locationCode: market.locationCode,
      languageCode: market.languageCode,
    }),
  );
  if (outcome.kind === "ok") {
    for (const row of outcome.data) {
      byKeyword.set(row.normalizedKeyword, adsToRow(row));
    }
  }
  return { outcome, byKeyword };
}

/** The keywords a city search asks local volumes for: every row, and the seeds. */
export function localVolumeKeywords(
  r: ResolvedSearch,
  seeds: readonly SeedAssembly[],
): string[] {
  const all = new Set<string>(overviewKeywords(r));
  for (const seed of seeds) {
    for (const row of seed.rows) {
      if (adsAcceptsKeyword(row.normalizedKeyword)) all.add(row.normalizedKeyword);
    }
  }
  return [...all].sort();
}

async function assembleLocal(
  r: ResolvedSearch,
  exec: Executor,
  seeds: readonly SeedAssembly[],
): Promise<Assembly["local"]> {
  // Labs works per country; a city or region gets its own volume, CPC and
  // competition from Google Ads, one call per 1,000 keywords.
  if (r.market.coverage !== "full" || !r.market.isLocal) return null;
  if (!seeds.every((seed) => seed.complete)) {
    return {
      outcomes: [],
      byKeyword: new Map(),
      unknownKeywordCount: r.seeds.length * r.limit + r.seeds.length,
    };
  }
  const keywords = localVolumeKeywords(r, seeds);
  const steps: Step<AdsKeywordRow[]>[] = [];
  for (let i = 0; i < keywords.length; i += ADS_VOLUME_KEYWORDS_PER_CALL) {
    steps.push(
      step(r.ctx, fetchAdsSearchVolume, "localVolume", {
        keywords: keywords.slice(i, i + ADS_VOLUME_KEYWORDS_PER_CALL),
        locationCode: r.market.locationCode,
        languageCode: r.market.languageCode,
      }),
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

export async function assemble(
  r: ResolvedSearch,
  exec: Executor,
): Promise<Assembly> {
  const [seeds, overview] = await Promise.all([
    Promise.all(r.seeds.map((seed) => assembleSeed(r, exec, seed))),
    assembleOverview(r, exec),
  ]);
  const local = await assembleLocal(r, exec, seeds);
  return { seeds, overview, local };
}

/** Every answer the assembly depends on, in one list. */
export function allOutcomes(assembly: Assembly): Outcome<unknown>[] {
  return [
    ...assembly.seeds.flatMap((seed) => seed.outcomes),
    ...(assembly.overview ? [assembly.overview.outcome] : []),
    ...(assembly.local?.outcomes ?? []),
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

  if (assembly.local) {
    assumptions.push({ key: "localVolume" });
    if (assembly.local.unknownKeywordCount !== null) {
      const usd = adsVolumePriceUsd(assembly.local.unknownKeywordCount);
      expectedUsd += usd;
      maxUsd += usd;
      units += Math.ceil(
        assembly.local.unknownKeywordCount / ADS_VOLUME_KEYWORDS_PER_CALL,
      );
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
