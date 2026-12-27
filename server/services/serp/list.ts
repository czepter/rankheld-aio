import * as dataforseoLocationRepo from "#server/repositories/dataforseo-location.repo";
import * as pageRepo from "#server/repositories/page.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpOwnPositionRepo from "#server/repositories/serp-own-position.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import { createProjectPageResolver } from "#server/utils/project-pages";
import { isSerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";
import type { SerpKeywordDevice } from "~~/shared/utils/serp-keyword-normalize";
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";
import { DEFAULT_SERP_LANGUAGE, DEFAULT_SERP_LOCATION_CODE } from "./constants";
import {
  isPositionKnown,
  type ListCoverage,
} from "~~/shared/utils/serp-coverage";
import {
  rankMovement,
  rankSide,
  type RankMovement,
} from "~~/shared/utils/rank-movement";
import { loadCoverage } from "./coverage";
import {
  completeOwnPositions,
  ownPositionDomain,
  type OwnPositionValue,
} from "./own-positions";
import { toFeatures, toItems } from "./ranking-shapes";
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
 * One measured day of a unit as the listing reads it: no `items`, but the own
 * position of the project's domain (stored, or computed for a day that has none
 * stored yet) and how far its list was checked.
 */
export type RankingRow = serpOwnPositionRepo.RankingSummaryRow & {
  own: OwnPositionValue;
  coverage: ListCoverage;
};
type TrackedRow = trackedKeywordRepo.TrackedKeywordRow;

/** The two measured days a DTO's position, change and competitor state come from. */
export type RankingPair = {
  current: RankingRow | null;
  previous: RankingRow | null;
};

/**
 * Chooses a tracking's pair from its unit's ranking rows (newest first, all
 * within the loaded window). The listing and the alert run differ only here.
 */
export type PickRankingPair = (
  rowsNewestFirst: readonly RankingRow[],
  tracked: TrackedRow,
) => RankingPair;

/**
 * The listing's pair: the newest measured day, whatever its date or status,
 * and the newest earlier day whose position is known (RANKH-115). "+3" in the
 * UI compares with the last known position.
 */
export const pickLatestTwo: PickRankingPair = (rowsNewestFirst) => ({
  current: rowsNewestFirst[0] ?? null,
  previous:
    rowsNewestFirst
      .slice(1)
      .find((row) => isPositionKnown(row.own.rank, row.coverage)) ?? null,
});

export type BuildTrackedKeywordDtosOptions = {
  /** Lower bound (inclusive, `YYYY-MM-DD`) of the ranking rows loaded. */
  sinceDate: string;
  /**
   * Returns the pair selection once the project's units are known, so a caller
   * can load what its selection needs (the alert run loads measurement status
   * and open tasks) for exactly those units.
   */
  pick: (
    serpKeywordIds: number[],
  ) => PickRankingPair | Promise<PickRankingPair>;
  /**
   * Whether to load tracked competitors and top-100 SERP JSONB items to
   * populate `dto.competitors`. Defaults to `true`. Pass `false` when the
   * caller never reads `dto.competitors`.
   */
  includeCompetitors?: boolean;
  /**
   * Whether to load keyword groups and rules to populate `groupId`,
   * `groupName`, and `groupIsManual`. Defaults to `true` (and always loaded
   * when `groupCuid` is set).
   */
  includeGroups?: boolean;
  /**
   * Whether to load project `pages` rows to resolve `rankingPage`. Defaults to
   * `true`.
   */
  includePages?: boolean;
  /**
   * Whether to load `serp_keyword_volumes` to populate `searchVolume`.
   * Defaults to `true`.
   */
  includeVolumes?: boolean;
  /**
   * Whether to load DataForSEO location names to populate `locationName`.
   * Defaults to `true`.
   */
  includeLocations?: boolean;
  /**
   * Optional predicate applied when `includeCompetitors !== false` to restrict
   * `serp_rankings.items` JSONB reads and competitor summarization to pairs
   * that actually need competitor data. When 0 pairs match,
   * `serpRankingRepo.listItemsByUnitDates` is skipped completely.
   */
  competitorPairFilter?: (tracked: TrackedRow, pair: RankingPair) => boolean;
  /**
   * Restrict DTO construction to tracked keywords resolving to this group
   * cuid. All project tracked keywords and groups are still loaded first so
   * `addedOn` (`firstTrackedDay`) and cross-group rule priority match an
   * unfiltered call; downstream SERP, coverage, competitor, volume, location,
   * and page reads are then scoped to this group's units.
   */
  groupCuid?: string;
};

/**
 * Minimal tracked-keyword movement shape for callers like `getProjectMovers`
 * that only rank active keyword movements without groups, competitors,
 * top-100 JSONB items, pages, keyword metadata, volumes, or locations.
 */
export type TrackedKeywordMovement = {
  id: string;
  keyword: string;
  active: boolean;
  pending: boolean;
  position: number | null;
  previousPosition: number | null;
  positionUnknown: boolean;
  checkedDepth: number | null;
  previousCheckedDepth: number | null;
  measuredOn: string | null;
  movement: RankMovement | null;
};

export type ListTrackedKeywordBasicPositionsOptions = {
  /** Exclude paused tracked keywords (`active === false`). Defaults to `false`. */
  activeOnly?: boolean;
  /** Reuse already-loaded `tracked_keywords` rows instead of re-querying. */
  trackedRows?: readonly TrackedRow[];
};

/**
 * Minimal tracked-keyword position shape for callers that only need rank,
 * delta, and URL matching (e.g. single-page detail) without competitors,
 * groups, volumes, locations, or page resolution.
 */
export type TrackedKeywordBasicPosition = {
  id: string;
  keyword: string;
  position: number | null;
  change: number | null;
  rankingUrl: string | null;
  targetPageUrl: string | null;
};

/**
 * Loads measured days per unit in `[sinceDate, today]`, newest first, with own
 * positions completed and list coverage attached. Shared by both the full DTO
 * listing and the slim basic-position listing so `pickLatestTwo` behaves
 * identically across both.
 */
async function loadRankingRowsByKeyword(
  projectId: number,
  domain: string,
  serpKeywordIds: number[],
  sinceDate: string,
): Promise<Map<number, RankingRow[]>> {
  // Measured days per unit in the window, newest first (the query orders by
  // date descending, and a unit has at most one row per day). Only what the
  // listing shows of a day is read: the own position, never the top 100.
  const summaryRows = await serpOwnPositionRepo.listSummariesSince(
    serpKeywordIds,
    ownPositionDomain(domain),
    sinceDate,
    projectId,
  );
  const newestDate = summaryRows.reduce(
    (newest, row) => (row.date > newest ? row.date : newest),
    sinceDate,
  );
  const [storedRows, { coverage }] = await Promise.all([
    completeOwnPositions(summaryRows, domain, projectId),
    loadCoverage(projectId, serpKeywordIds, sinceDate, newestDate),
  ]);
  const rowsByKeyword = new Map<number, RankingRow[]>();
  for (const row of storedRows) {
    const rankingRow: RankingRow = {
      ...row,
      coverage: coverage(row),
    };
    const rows = rowsByKeyword.get(row.serpKeywordId);
    if (rows) rows.push(rankingRow);
    else rowsByKeyword.set(row.serpKeywordId, [rankingRow]);
  }
  return rowsByKeyword;
}

/**
 * Slim tracked-keyword positions (active and inactive, newest first — matching
 * `listTrackedKeywordDtos`) for callers like `getProjectPageDetail` that only
 * match keywords to a page and show position, delta, and URLs.
 *
 * Skips keyword groups, tracked competitors, top-100 SERP JSONB items,
 * duplicate `pages` reads, `serp_keywords` metadata, search volumes, and
 * DataForSEO locations.
 */
export async function listTrackedKeywordBasicPositions(
  projectId: number,
  domain: string,
  options: ListTrackedKeywordBasicPositionsOptions = {},
): Promise<TrackedKeywordBasicPosition[]> {
  const loaded =
    options.trackedRows ??
    (await trackedKeywordRepo.listByProjectOrderedByCreatedAtDesc(projectId));
  const tracked = options.activeOnly
    ? loaded.filter((row) => row.active)
    : loaded;
  if (tracked.length === 0) return [];

  const serpKeywordIds = [...new Set(tracked.map((t) => t.serpKeywordId))];
  const rowsByKeyword = await loadRankingRowsByKeyword(
    projectId,
    domain,
    serpKeywordIds,
    serpRankingRepo.recentRankingsLowerBound(),
  );

  return tracked.map((row) => {
    const ranking = pickLatestTwo(
      rowsByKeyword.get(row.serpKeywordId) ?? [],
      row,
    );
    const currentOwn = ranking.current?.own ?? null;
    const currentRank = currentOwn?.rank ?? null;
    const previousRank = ranking.previous?.own.rank ?? null;
    const change =
      currentRank !== null && previousRank !== null
        ? previousRank - currentRank
        : null;

    return {
      id: row.cuid,
      keyword: row.keyword,
      position: currentRank,
      change,
      rankingUrl: currentOwn?.url ?? null,
      targetPageUrl: row.targetPageUrl ?? null,
    };
  });
}

/**
 * Slim active tracked-keyword movements (newest first, matching
 * `listTrackedKeywordDtos` tie-breaking order) for callers like
 * `getProjectMovers`.
 *
 * Filters out paused keywords (`active === false`) before loading own
 * positions and coverage, and skips groups, group rules, competitors,
 * `serp_rankings.items` JSONB, `serp_keywords` metadata, volumes, locations,
 * and `pages`.
 */
export async function listTrackedKeywordMovements(
  projectId: number,
  domain: string,
): Promise<TrackedKeywordMovement[]> {
  const loaded =
    await trackedKeywordRepo.listByProjectOrderedByCreatedAtDesc(projectId);
  const tracked = loaded.filter((row) => row.active);
  if (tracked.length === 0) return [];

  const serpKeywordIds = [...new Set(tracked.map((t) => t.serpKeywordId))];
  const rowsByKeyword = await loadRankingRowsByKeyword(
    projectId,
    domain,
    serpKeywordIds,
    serpRankingRepo.recentRankingsLowerBound(),
  );

  return tracked.map((row) => {
    const ranking = pickLatestTwo(
      rowsByKeyword.get(row.serpKeywordId) ?? [],
      row,
    );
    const currentRank = ranking.current?.own.rank ?? null;
    const previousRank = ranking.previous?.own.rank ?? null;
    const positionUnknown =
      ranking.current !== null &&
      !isPositionKnown(currentRank, ranking.current.coverage);

    return {
      id: row.cuid,
      keyword: row.keyword,
      active: row.active,
      pending: !ranking.current,
      position: currentRank,
      previousPosition: previousRank,
      positionUnknown,
      checkedDepth: ranking.current?.coverage.checkedDepth ?? null,
      previousCheckedDepth: ranking.previous?.coverage.checkedDepth ?? null,
      measuredOn: ranking.current?.date ?? null,
      movement: rankMovement(
        ranking.previous && rankSide(previousRank, ranking.previous.coverage),
        ranking.current && rankSide(currentRank, ranking.current.coverage),
      ),
    };
  });
}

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
  const built = await buildTrackedKeywordDtos(projectId, domain, {
    sinceDate: serpRankingRepo.recentRankingsLowerBound(),
    pick: () => pickLatestTwo,
  });
  return built.map((entry) => entry.dto);
}

/**
 * `listTrackedKeywordDtos` with the pair selection and the window left to the
 * caller, returning each DTO next to the tracking row it was built from.
 */
export async function buildTrackedKeywordDtos(
  projectId: number,
  domain: string,
  options: BuildTrackedKeywordDtosOptions,
): Promise<{ tracked: TrackedRow; dto: TrackedKeywordDto }[]> {
  const { groupCuid, competitorPairFilter } = options;
  const includeCompetitors = options.includeCompetitors ?? true;
  const includeGroups =
    groupCuid !== undefined ? true : (options.includeGroups ?? true);
  const includePages = options.includePages ?? true;
  const includeVolumes = options.includeVolumes ?? true;
  const includeLocations = options.includeLocations ?? true;

  let tracked: TrackedRow[];
  let groups: Awaited<ReturnType<typeof loadTrackedKeywordGroupsWithRules>>;
  let trackedCompetitors: Awaited<
    ReturnType<typeof trackedCompetitorRepo.listByProject>
  >;
  let pageRows: Awaited<ReturnType<typeof pageRepo.listByProjectId>>;

  if (groupCuid !== undefined) {
    // Load all tracked keywords and groups first so `firstTrackedDay` (for
    // `addedOn`) and cross-group rule priority remain identical to an
    // unfiltered call, while avoiding competitor/page queries for empty groups.
    [tracked, groups] = await Promise.all([
      trackedKeywordRepo.listByProjectOrderedByCreatedAtDesc(projectId),
      loadTrackedKeywordGroupsWithRules(projectId),
    ]);
    trackedCompetitors = [];
    pageRows = [];
  } else {
    [tracked, groups, trackedCompetitors, pageRows] = await Promise.all([
      trackedKeywordRepo.listByProjectOrderedByCreatedAtDesc(projectId),
      includeGroups
        ? loadTrackedKeywordGroupsWithRules(projectId)
        : Promise.resolve([]),
      includeCompetitors
        ? trackedCompetitorRepo.listByProject(projectId)
        : Promise.resolve([]),
      includePages ? pageRepo.listByProjectId(projectId) : Promise.resolve([]),
    ]);
  }

  if (tracked.length === 0) return [];

  /* The first day's set is the start of the tracking, not an addition. */
  const isoDay = (date: Date) => date.toISOString().slice(0, 10);
  const firstTrackedDay = tracked
    .map((row) => isoDay(row.createdAt))
    .sort()[0]!;

  const resolvedGroupByTrackedId = includeGroups
    ? new Map(
        tracked.map((row) => [
          row.id,
          resolveTrackedKeywordGroup(
            row.normalizedKeyword,
            row.groupId,
            groups,
          ),
        ]),
      )
    : new Map<number, null>();

  const scopedTracked =
    groupCuid !== undefined
      ? tracked.filter(
          (row) => resolvedGroupByTrackedId.get(row.id)?.cuid === groupCuid,
        )
      : tracked;

  if (scopedTracked.length === 0) return [];

  const serpKeywordIds = [
    ...new Set(scopedTracked.map((t) => t.serpKeywordId)),
  ];

  // Once the technical units are loaded, search volumes and location names run
  // in parallel with `loadRankingRowsByKeyword` and `options.pick` instead of
  // waiting behind rankings in two extra sequential waves.
  const keywordMetadataPromise = serpKeywordRepo
    .findByIds(serpKeywordIds)
    .then(async (keywordRows) => {
      const normalizedKeywords = includeVolumes
        ? [...new Set(keywordRows.map((k) => k.normalizedKeyword))]
        : [];
      const locationCodes = includeLocations
        ? [...new Set(keywordRows.map((k) => k.locationCode))]
        : [];
      const [volumeRows, locationRows] = await Promise.all([
        includeVolumes
          ? serpKeywordRepo.findVolumesByNormalizedKeywords(normalizedKeywords)
          : Promise.resolve([]),
        includeLocations
          ? dataforseoLocationRepo.listByCodes(locationCodes)
          : Promise.resolve([]),
      ]);
      return { keywordRows, volumeRows, locationRows };
    });

  const [
    { keywordRows, volumeRows, locationRows },
    rowsByKeyword,
    pick,
    scopedCompetitors,
    scopedPageRows,
  ] = await Promise.all([
    keywordMetadataPromise,
    loadRankingRowsByKeyword(
      projectId,
      domain,
      serpKeywordIds,
      options.sinceDate,
    ),
    options.pick(serpKeywordIds),
    groupCuid !== undefined && includeCompetitors
      ? trackedCompetitorRepo.listByProject(projectId)
      : Promise.resolve(trackedCompetitors),
    groupCuid !== undefined && includePages
      ? pageRepo.listByProjectId(projectId)
      : Promise.resolve(pageRows),
  ]);

  trackedCompetitors = scopedCompetitors;
  pageRows = scopedPageRows;

  const resolvePage = includePages
    ? createProjectPageResolver(pageRows)
    : () => undefined;
  const keywordById = new Map(keywordRows.map((k) => [k.id, k]));

  const pairs = scopedTracked.map(
    (row) =>
      [row, pick(rowsByKeyword.get(row.serpKeywordId) ?? [], row)] as const,
  );

  // The competitors on a SERP need its items, and only the two days a DTO is
  // built from. Without tracked competitors (or when `includeCompetitors` is
  // false, or no pair matches `competitorPairFilter`) nothing of the top 100
  // is read.
  const competitorEligible =
    includeCompetitors && trackedCompetitors.length > 0
      ? pairs.map(([row, ranking]) =>
          competitorPairFilter ? competitorPairFilter(row, ranking) : true,
        )
      : null;

  const itemsByDay = new Map<string, ReturnType<typeof toItems>>();
  if (competitorEligible) {
    const days = new Map<string, { serpKeywordId: number; date: string }>();
    for (let i = 0; i < pairs.length; i += 1) {
      if (!competitorEligible[i]) continue;
      const [, ranking] = pairs[i]!;
      for (const day of [ranking.current, ranking.previous]) {
        if (day) {
          days.set(`${day.serpKeywordId}|${day.date}`, {
            serpKeywordId: day.serpKeywordId,
            date: day.date,
          });
        }
      }
    }
    if (days.size > 0) {
      for (const row of await serpRankingRepo.listItemsByUnitDates(
        [...days.values()],
        projectId,
      )) {
        itemsByDay.set(`${row.serpKeywordId}|${row.date}`, toItems(row.items));
      }
    }
  }
  const itemsOf = (day: RankingRow | null) =>
    day ? (itemsByDay.get(`${day.serpKeywordId}|${day.date}`) ?? []) : null;

  const volumeByKey = new Map(
    volumeRows.map((v) => [
      `${v.normalizedKeyword}:${v.locationCode}:${v.languageCode}`,
      v,
    ]),
  );

  const locationNameByCode = new Map(
    locationRows.map((l) => [l.locationCode, l.locationName]),
  );

  // matchKeywordCompetitors also resolves each competitor's project-wide
  // average position. The listing does not render that, so an empty map is
  // passed rather than paying for listCompetitorsWithSummary, which walks
  // every tracked keyword's latest SERP.
  const noAvgPositions = new Map<string, number | null>();

  return pairs.map(([row, ranking], i) => {
    const unit = keywordById.get(row.serpKeywordId);
    const wantCompetitors = competitorEligible?.[i] ?? false;
    const currentItems = wantCompetitors
      ? (itemsOf(ranking.current) ?? [])
      : [];
    const currentOwn = ranking.current?.own ?? null;
    const currentRank = currentOwn?.rank ?? null;
    const previousItems = wantCompetitors ? itemsOf(ranking.previous) : null;
    const previousRank = ranking.previous?.own.rank ?? null;
    const positionUnknown =
      ranking.current !== null &&
      !isPositionKnown(currentRank, ranking.current.coverage);
    const competitors = !wantCompetitors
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
    const rankingPage = currentOwn?.url
      ? resolvePage(currentOwn.url)
      : undefined;
    const resolvedGroup = resolvedGroupByTrackedId.get(row.id) ?? null;

    const locationCode = unit?.locationCode ?? DEFAULT_SERP_LOCATION_CODE;

    const dto: TrackedKeywordDto = {
      id: row.cuid,
      keyword: row.keyword,
      addedOn:
        isoDay(row.createdAt) > firstTrackedDay ? isoDay(row.createdAt) : null,
      device: (unit?.device === "mobile"
        ? "mobile"
        : "desktop") as SerpKeywordDevice,
      locationCode,
      locationName: locationNameByCode.get(locationCode) ?? null,
      languageCode: unit?.languageCode ?? DEFAULT_SERP_LANGUAGE,
      source: row.source === "gsc" ? "gsc" : "manual",
      targetPageUrl: row.targetPageUrl ?? null,
      active: row.active,
      fetchFrequency: isSerpFetchFrequency(row.fetchFrequency)
        ? row.fetchFrequency
        : "medium",
      position: currentRank,
      previousPosition: previousRank,
      positionUnknown,
      checkedDepth: ranking.current?.coverage.checkedDepth ?? null,
      change,
      movement: rankMovement(
        ranking.previous && rankSide(previousRank, ranking.previous.coverage),
        ranking.current && rankSide(currentRank, ranking.current.coverage),
      ),
      measuredOn: ranking.current?.date ?? null,
      features: ranking.current ? toFeatures(ranking.current.features) : [],
      searchVolume: volume?.searchVolume ?? null,
      lastMeasuredAt: ranking.current
        ? ranking.current.fetchedAt.toISOString()
        : null,
      pending: !ranking.current,
      rankingUrl: currentOwn?.url ?? null,
      rankingTitle: currentOwn?.title ?? null,
      rankingPage: rankingPage
        ? {
            id: rankingPage.cuid,
            url: rankingPage.url,
            title: rankingPage.title ?? null,
          }
        : null,
      competitors,
      cannibalizationUrls: currentOwn?.duplicateUrls ?? [],
      groupId: resolvedGroup?.cuid ?? null,
      groupName: resolvedGroup?.name ?? null,
      // Manual pin takes priority in resolveTrackedKeywordGroup, so a non-null
      // resolvedGroup while row.groupId is set is always the pinned group (not
      // a rule match) — unless the pinned group itself was deleted, in which
      // case resolvedGroup is null and this correctly reports "not manual".
      groupIsManual: row.groupId !== null && resolvedGroup !== null,
    };
    return { tracked: row, dto };
  });
}
