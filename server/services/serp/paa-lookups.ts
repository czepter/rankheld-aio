import { componentLogger } from "#server/infra/logger";
import * as projectRepo from "#server/repositories/project.repo";
import * as researchSearchRepo from "#server/repositories/research-search.repo";
import { getLocationByCode } from "#server/services/dataforseo/reference-data";
import { fetchPaaLive } from "#server/services/provider/calls/serp";
import { requireProjectAccess } from "#server/services/projects/access";
import { ServiceError } from "#server/services/errors";
import { recordSearch, listSearches } from "#server/services/research/history";
import { linkSearchAnswers } from "#server/services/research/search-answers";
import { amountsVisibleTo } from "#server/services/spend/amounts-visible";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";
import { paaQuestionsOf } from "./paa-answer";
import { projectDomain } from "./constants";

const log = componentLogger("paaLookups");

/** Kind of the shared research history (`research_searches`). */
export const PAA_RESEARCH_KIND = "paa";

/** What was asked; reopening a lookup peeks the stored answer with it. */
export type StoredPaaParams = {
  keyword: string;
  locationCode: number;
  languageCode: string;
  device: SerpKeywordDevice;
  clickDepth: number;
};

/**
 * Keeps a paid lookup readable: one entry per term, market, device and click
 * depth, with its answer stored beyond the cache time. The money is spent
 * either way, so a failure here is logged and the answer is still returned
 * without a cuid.
 */
export async function recordPaaLookup(input: {
  projectId: number;
  userId: string;
  params: StoredPaaParams;
  locationName: string | null;
  questionCount: number;
  /** What this run cost; 0 for an answer served from the cache. */
  costUsd: number;
  answerKey: string | null;
}): Promise<string | null> {
  try {
    const saved = await recordSearch({
      projectId: input.projectId,
      actor: input.userId,
      kind: PAA_RESEARCH_KIND,
      params: input.params,
      label: [input.params.keyword, input.locationName]
        .filter(Boolean)
        .join(" · "),
      resultRows: input.questionCount,
      costUsd: input.costUsd,
      answerKeys: [input.answerKey],
    });
    return saved.cuid;
  } catch (error) {
    log.error({ err: error }, "could not record a PAA lookup");
    return null;
  }
}

/**
 * The stored "people also ask" lookups of a project, newest first; with
 * `searchCuid` one of them opened from its stored answer. Reading never pays,
 * never calls the provider and writes no ledger entry. An answer past its
 * cache time is still shown, marked `stale`.
 */
export async function listPaaLookups(input: {
  userId: string;
  projectCuid: string;
  searchCuid?: string;
  limit: number;
}) {
  const project = await requireProjectAccess(
    input.userId,
    input.projectCuid,
    "project.read",
  );

  if (!input.searchCuid) {
    const lookups = await listSearches(
      input.userId,
      input.projectCuid,
      PAA_RESEARCH_KIND,
    );
    return {
      status: "ok" as const,
      totalLookups: lookups.length,
      lookups: lookups.slice(0, input.limit).map((row) => ({
        searchCuid: row.cuid,
        ...(row.params as StoredPaaParams),
        questionCount: row.resultRows,
        firstFetchedAt: row.createdAt,
        lastRunAt: row.lastRunAt,
        // False once the stored answer is gone: fetch again to see it.
        viewable: row.viewable,
        paidUsd: row.costUsd,
      })),
    };
  }

  const row = await researchSearchRepo.findByCuid(project.id, input.searchCuid);
  if (!row || row.kind !== PAA_RESEARCH_KIND) {
    throw new ServiceError(404, "Lookup not found");
  }
  const params = row.params as StoredPaaParams;
  const hit = await fetchPaaLive.peek(
    {
      actor: input.userId,
      projectCuid: input.projectCuid,
      feature: "paa_live",
    },
    params,
    { allowExpired: true },
  );
  if (!hit) {
    return {
      status: "expired" as const,
      searchCuid: row.cuid,
      ...params,
      note: "The stored answer is gone. rankheld_fetch_paa with the same parameters fetches it again and costs money.",
    };
  }

  await researchSearchRepo.touch(row.id);
  await linkSearchAnswers(project.id, row.id, [hit.answerKey]);

  const domain = projectDomain(project.rootUrl ?? "");
  const [ownProfiles, location, showAmounts] = await Promise.all([
    projectRepo.findOwnProfileUrlsById(project.id),
    getLocationByCode(params.locationCode),
    amountsVisibleTo(input.userId),
  ]);
  return {
    status: "ok" as const,
    searchCuid: row.cuid,
    ...params,
    locationName: location?.locationName ?? null,
    questions: paaQuestionsOf(hit.data.featureItems, domain, ownProfiles),
    cached: true,
    stale: hit.stale,
    fetchedAt: hit.fetchedAt.toISOString(),
    paidUsd: showAmounts ? hit.costUsd : null,
  };
}
