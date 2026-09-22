import * as pageRepo from "#server/repositories/page.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import {
  ownItemForDomain,
  ownRankForDomain,
} from "#server/workers/lib/serp/dataforseo";
import { createProjectPageResolver } from "#server/utils/project-pages";
import { isSerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";
import { DEFAULT_SERP_LANGUAGE, DEFAULT_SERP_LOCATION_CODE } from "./constants";
import { ownDuplicateUrls, toFeatures, toItems } from "./ranking-shapes";
import {
  loadTrackedKeywordGroupsWithRules,
  resolveTrackedKeywordGroup,
} from "./group-resolve";
import {
  aheadDomains,
  matchKeywordCompetitors,
  summarizeKeywordCompetitors,
} from "./keyword-competitors";

/**
 * Build tracked-keyword DTOs for a project: the shared SERP is joined per
 * project by matching the project's own domain against the top-100. Position &
 * change are derived from the latest two measured days. Relocated from
 * server/utils/serp-keywords.ts's `listTrackedKeywordDtos` (Task 5 of the
 * sub-project 4 plan), database calls routed through repositories.
 */
export async function listTrackedKeywordDtos(
  projectId: number,
  domain: string,
): Promise<TrackedKeywordDto[]> {
  const [tracked, groups, trackedCompetitors, pageRows] = await Promise.all([
    trackedKeywordRepo.listByProjectOrderedByCreatedAtDesc(projectId),
    loadTrackedKeywordGroupsWithRules(projectId),
    trackedCompetitorRepo.listByProject(projectId),
    pageRepo.listByProjectId(projectId),
  ]);

  if (tracked.length === 0) return [];

  const resolvePage = createProjectPageResolver(pageRows);

  const serpKeywordIds = [...new Set(tracked.map((t) => t.serpKeywordId))];

  const keywordRows = await serpKeywordRepo.findByIds(serpKeywordIds);
  const keywordById = new Map(keywordRows.map((k) => [k.id, k]));

  // Latest measured days per unit (fetch a small window, reduce in JS).
  const rankingRows = await serpRankingRepo.listBySerpKeywordIds(
    serpKeywordIds,
    serpRankingRepo.recentRankingsLowerBound(),
  );

  const latestByKeyword = new Map<
    number,
    {
      current: (typeof rankingRows)[number] | null;
      previous: (typeof rankingRows)[number] | null;
      // Third-most-recent row, kept only so the ranking-alerts "lost" rule
      // can require two consecutive misses instead of firing on one off
      // night — see TrackedKeywordDto.twoRunsAgoPosition.
      twoRunsAgo: (typeof rankingRows)[number] | null;
    }
  >();
  for (const row of rankingRows) {
    const entry = latestByKeyword.get(row.serpKeywordId) ?? {
      current: null,
      previous: null,
      twoRunsAgo: null,
    };
    if (!entry.current) entry.current = row;
    else if (!entry.previous) entry.previous = row;
    else if (!entry.twoRunsAgo) entry.twoRunsAgo = row;
    latestByKeyword.set(row.serpKeywordId, entry);
  }

  const normalizedKeywords = [
    ...new Set(keywordRows.map((k) => k.normalizedKeyword)),
  ];
  const volumeRows =
    await serpKeywordRepo.findVolumesByNormalizedKeywords(normalizedKeywords);
  const volumeByKey = new Map(
    volumeRows.map((v) => [
      `${v.normalizedKeyword}:${v.locationCode}:${v.languageCode}`,
      v,
    ]),
  );

  // matchKeywordCompetitors also resolves each competitor's project-wide
  // average position. The listing does not render that, so an empty map is
  // passed rather than paying for listCompetitorsWithSummary, which walks
  // every tracked keyword's latest SERP.
  const noAvgPositions = new Map<string, number | null>();

  return tracked.map((row) => {
    const unit = keywordById.get(row.serpKeywordId);
    const ranking = latestByKeyword.get(row.serpKeywordId);
    const currentItems = ranking?.current ? toItems(ranking.current.items) : [];
    const currentItem = ranking?.current
      ? ownItemForDomain(currentItems, domain)
      : null;
    const currentRank = currentItem?.rank ?? null;
    const previousItems = ranking?.previous
      ? toItems(ranking.previous.items)
      : null;
    const previousRank = previousItems
      ? ownRankForDomain(previousItems, domain)
      : null;
    const twoRunsAgoItems = ranking?.twoRunsAgo
      ? toItems(ranking.twoRunsAgo.items)
      : null;
    const twoRunsAgoRank = twoRunsAgoItems
      ? ownRankForDomain(twoRunsAgoItems, domain)
      : null;
    const competitors =
      trackedCompetitors.length === 0
        ? { top: null, ahead: 0, onSerp: 0, tracked: 0 }
        : summarizeKeywordCompetitors(
            matchKeywordCompetitors(
              trackedCompetitors,
              currentItems,
              currentRank,
              noAvgPositions,
            ),
            currentRank,
            aheadDomains(previousItems, previousRank),
          );
    const change =
      currentRank !== null && previousRank !== null
        ? previousRank - currentRank
        : null;
    const volume = unit
      ? volumeByKey.get(
          `${unit.normalizedKeyword}:${unit.locationCode}:${unit.languageCode}`,
        )
      : undefined;
    const rankingPage = currentItem?.url
      ? resolvePage(currentItem.url)
      : undefined;
    const resolvedGroup = resolveTrackedKeywordGroup(
      row.normalizedKeyword,
      row.groupId,
      groups,
    );

    return {
      id: row.cuid,
      keyword: row.keyword,
      device: (unit?.device === "mobile"
        ? "mobile"
        : "desktop") as SerpKeywordDevice,
      locationCode: unit?.locationCode ?? DEFAULT_SERP_LOCATION_CODE,
      languageCode: unit?.languageCode ?? DEFAULT_SERP_LANGUAGE,
      source: row.source === "gsc" ? "gsc" : "manual",
      targetPageUrl: row.targetPageUrl ?? null,
      active: row.active,
      fetchFrequency: isSerpFetchFrequency(row.fetchFrequency)
        ? row.fetchFrequency
        : "medium",
      position: currentRank,
      previousPosition: previousRank,
      twoRunsAgoPosition: twoRunsAgoRank,
      change,
      features: ranking?.current ? toFeatures(ranking.current.features) : [],
      searchVolume: volume?.searchVolume ?? null,
      lastMeasuredAt: ranking?.current
        ? ranking.current.fetchedAt.toISOString()
        : null,
      pending: !ranking?.current,
      rankingUrl: currentItem?.url ?? null,
      rankingTitle: currentItem?.title ?? null,
      rankingPage: rankingPage
        ? {
            id: rankingPage.cuid,
            url: rankingPage.url,
            title: rankingPage.title ?? null,
          }
        : null,
      competitors,
      cannibalizationUrls: ownDuplicateUrls(currentItems, domain),
      groupId: resolvedGroup?.cuid ?? null,
      groupName: resolvedGroup?.name ?? null,
      // Manual pin takes priority in resolveTrackedKeywordGroup, so a non-null
      // resolvedGroup while row.groupId is set is always the pinned group (not
      // a rule match) — unless the pinned group itself was deleted, in which
      // case resolvedGroup is null and this correctly reports "not manual".
      groupIsManual: row.groupId !== null && resolvedGroup !== null,
    };
  });
}
