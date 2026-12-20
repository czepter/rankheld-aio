import * as projectKeywordMetricRepo from "#server/repositories/project-keyword-metric.repo";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import type { KeywordResearchRow } from "~~/shared/types/keyword-research";
import { normalizeSeed } from "~~/shared/utils/keyword-research";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";

import { openResearchSearch } from "./keyword-research";

export const MAX_KEPT_KEYWORDS_PER_REQUEST = 2000;

export type KeepMetricsInput = {
  searchCuid: string;
  seed: string;
  /** The keywords the project keeps (tracked, saved). */
  keywords: string[];
};

export type KeepMetricsResult = {
  written: number;
  /** Keywords with no metrics to keep: not in the result, or the result expired. */
  withoutMetrics: number;
};

function flatten(rows: readonly KeywordResearchRow[]): KeywordResearchRow[] {
  return rows.flatMap((row) => [
    { ...row, variants: undefined },
    ...flatten(row.variants ?? []),
  ]);
}

/**
 * Writes the metrics a project keeps of researched keywords into
 * `project_keyword_metrics`: the numbers the research table showed, read from
 * the provider cache and never sent by the browser. Called after a keyword is
 * tracked from research (and by the saved list of RANKH-50). It never calls the
 * provider: when the cached result has expired, nothing is written and the
 * answer says so.
 */
export async function keepResearchMetrics(
  actor: Actor,
  projectCuid: string,
  input: KeepMetricsInput,
): Promise<KeepMetricsResult> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  const wanted = [
    ...new Set(input.keywords.map((keyword) => normalizeSerpKeyword(keyword))),
  ].filter((keyword) => keyword !== "");
  if (wanted.length === 0) return { written: 0, withoutMetrics: 0 };
  if (wanted.length > MAX_KEPT_KEYWORDS_PER_REQUEST) {
    throw new ServiceError(
      400,
      `At most ${MAX_KEPT_KEYWORDS_PER_REQUEST} keywords per request`,
      { code: "too_many_keywords" },
    );
  }

  // Only the keywords' own seed is needed: another seed of the search that
  // failed or expired must not stop the metrics of this one from being kept.
  const seedKey = normalizeSeed(input.seed);
  const opened = await openResearchSearch(
    actor,
    projectCuid,
    input.searchCuid,
    {
      onlySeed: seedKey,
      // Saving calls this inside its transaction.
      readOnly: true,
    },
  );
  if (opened.expired) return { written: 0, withoutMetrics: wanted.length };
  // A city search whose local volumes are missing shows empty local cells.
  // Writing those would replace the numbers the project already keeps with
  // nothing; it writes nothing until the local volumes are there.
  if (opened.missing?.localVolumes.includes(seedKey)) {
    return { written: 0, withoutMetrics: wanted.length };
  }

  const seed = opened.result.seeds.find(
    (candidate) => candidate.seed === seedKey,
  );
  if (!seed) throw new ServiceError(404, "Seed not found in this search");

  const rows = new Map<
    string,
    Omit<KeywordResearchRow, "isTracked" | "isSaved">
  >();
  for (const row of flatten(seed.rows)) rows.set(row.normalizedKeyword, row);
  if (seed.overview) {
    rows.set(seed.seed, {
      keyword: seed.seed,
      normalizedKeyword: seed.seed,
      ...seed.overview,
    });
  }

  const { market } = opened.result;
  const fetchedAt = seed.fetchedAt ? new Date(seed.fetchedAt) : new Date();
  // A basic result has no difficulty and intent to give; what is stored of
  // them from an earlier full result stays.
  const keepEnrichment = opened.result.coverage !== "full";
  const writes = wanted.flatMap((keyword) => {
    const row = rows.get(keyword);
    if (!row) return [];
    return [
      {
        projectId: project.id,
        normalizedKeyword: keyword,
        locationCode: market.locationCode,
        languageCode: market.languageCode,
        volume: row.volume,
        cpc: row.cpc,
        competition: row.competition,
        difficulty: row.difficulty,
        intent: row.intent,
        intentSource: row.intent === null ? null : "provider",
        monthlySearches: row.monthlySearches,
        nationalLocationCode: market.nationalLocationCode,
        clickstream: row.clickstream,
        fetchedAt,
      },
    ];
  });
  await projectKeywordMetricRepo.upsertMany(writes, { keepEnrichment });
  return {
    written: writes.length,
    withoutMetrics: wanted.length - writes.length,
  };
}

/** What a ranked keyword table shows of a keyword, and when the provider said it. */
export type TableMetrics = {
  volume: number | null;
  cpc: number | null;
  difficulty: number | null;
  fetchedAt: Date;
};

/**
 * Keeps what a domain research or keyword gap table showed of the wanted
 * keywords, for a project the caller has already checked. The rows come from the
 * provider cache, never from the browser. Both tables hold national numbers, and
 * stored volume and CPC are local to their location, so a city market keeps
 * nothing until a metric refresh loads the local figures.
 */
export async function keepTableMetrics(
  projectId: number,
  market: {
    locationCode: number;
    languageCode: string;
    nationalLocationCode: number;
  },
  shown: ReadonlyMap<string, TableMetrics>,
  wanted: readonly string[],
): Promise<KeepMetricsResult> {
  const local = market.locationCode !== market.nationalLocationCode;
  const writes = wanted.flatMap((keyword) => {
    const row = local ? undefined : shown.get(keyword);
    if (!row) return [];
    const { volume, cpc, difficulty, fetchedAt } = row;
    if (volume === null && cpc === null && difficulty === null) return [];
    return [
      {
        projectId,
        normalizedKeyword: keyword,
        locationCode: market.locationCode,
        languageCode: market.languageCode,
        volume,
        cpc,
        difficulty,
        nationalLocationCode: market.nationalLocationCode,
        fetchedAt,
      },
    ];
  });
  await projectKeywordMetricRepo.upsertMany(writes, { partial: true });
  return {
    written: writes.length,
    withoutMetrics: wanted.length - writes.length,
  };
}
