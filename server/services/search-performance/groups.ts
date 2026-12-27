import * as bingQueryWeeklyRepo from "#server/repositories/bing-query-weekly.repo";
import type { ProjectRow } from "#server/repositories/project.repo";
import {
  weightedPosition,
  wholeWeekAnchorBounds,
} from "#server/services/bing/aggregate";
import {
  buildQueryGroupRows,
  collectBingQuerySums,
  COMBINED_ROW_CAP,
  excludedReason,
  groupRow,
  loadContextForProject,
  loadWeeks,
  NO_WEEKS,
  toWeeks,
  type MemberSums,
} from "#server/services/bing/read";
import { ServiceError } from "#server/services/errors";
import {
  getKeywordGroupDetail,
  getKeywordGroupDetailForProject,
} from "#server/services/groups/keyword-group-detail";
import { listKeywordGroups } from "#server/services/groups/keyword-group-list";
import {
  buildKeywordGroupDetail,
  loadKeywordGroupByCuid,
  loadKeywordGroupsWithRules,
  loadKeywordQueryCandidates,
  matchGroupQueries,
  type KeywordGroupRecord,
  type KeywordQueryCandidate,
} from "#server/services/groups/keyword-group-shared";
import { requireProjectAccess } from "#server/services/projects/access";
import { aggregateProjectQueryDetail } from "#server/utils/project-query-detail";
import {
  getProjectPerformanceComparisonDateRange,
  type ProjectPerformanceRequestFilters,
} from "#server/utils/project-performance-filters";
import type {
  KeywordGroupDetailResponse,
  KeywordGroupListResponse,
  KeywordGroupSummary,
} from "~~/shared/types/keyword-groups";
import type { SearchPerformanceBingMeta } from "~~/shared/types/search-performance";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import type { SearchPerformanceSource } from "~~/shared/utils/search-performance-sources";

import {
  combineGroup,
  combineMember,
  combinePosition,
  ctrOf,
  percentOrNull,
  trendBetween,
  type BingGroupSide,
  type CombinedMemberRow,
} from "./merge";
import { NO_BING } from "./queries";
import { bingTrendBounds } from "./trend";

export type CombinedGroupListResult = KeywordGroupListResponse & {
  bing?: SearchPerformanceBingMeta;
};
export type CombinedGroupDetailResult = KeywordGroupDetailResponse & {
  bing?: SearchPerformanceBingMeta;
};

type BingWindow = {
  meta: SearchPerformanceBingMeta;
  siteId: number;
  projectId: number;
  bounds: { from: string; to: string } | null;
  compareBounds: { from: string; to: string } | null;
  /** The newest Bing week and the one before, for the 7-day trend. */
  trend: ReturnType<typeof bingTrendBounds>;
};

/** The range Google and Bing both compare the period with. */
const comparisonOf = (filters: ProjectPerformanceRequestFilters) =>
  getProjectPerformanceComparisonDateRange(filters);

/** The Bing side of a request for an already-authorized project, or why there is none. */
async function openBingWindow(
  project: ProjectRow,
  filters: ProjectPerformanceRequestFilters,
): Promise<{ meta: SearchPerformanceBingMeta; window: BingWindow | null }> {
  const context = await loadContextForProject(project);
  if (!context) return { meta: NO_BING, window: null };
  const base = { connected: true, reauthRequired: context.reauthRequired };
  const excluded = excludedReason(filters, { brandCapable: false });
  if (excluded) {
    return {
      meta: { ...base, excludedReason: excluded, weeks: NO_WEEKS },
      window: null,
    };
  }
  const siteId = context.site.id;
  const bounds = wholeWeekAnchorBounds(filters.startDate, filters.endDate);
  const comparison = getProjectPerformanceComparisonDateRange(filters);
  const [weeksSummary, coverage] = await Promise.all([
    loadWeeks(siteId, filters.startDate, filters.endDate),
    bounds
      ? bingQueryWeeklyRepo.coverage(siteId)
      : Promise.resolve({ firstPeriod: null, lastPeriod: null }),
  ]);
  const meta: SearchPerformanceBingMeta = {
    ...base,
    excludedReason: null,
    weeks: toWeeks(weeksSummary),
  };
  return {
    meta,
    window: {
      meta,
      siteId,
      projectId: context.project.id,
      bounds,
      compareBounds: wholeWeekAnchorBounds(
        comparison.startDate,
        comparison.endDate,
      ),
      trend: bingTrendBounds(coverage.lastPeriod),
    },
  };
}

const sideOf = (row: {
  clicks: number;
  impressions: number;
  position: number | null;
  totalMembers: number;
}): BingGroupSide => ({
  clicks: row.clicks,
  impressions: row.impressions,
  position: row.position,
  totalMembers: row.totalMembers,
});

function buildBingBaseGroupSummary(
  group: KeywordGroupRecord,
  candidates: readonly KeywordQueryCandidate[],
): { summary: KeywordGroupSummary; capped: boolean } {
  const { matched, capped } = matchGroupQueries(group, candidates);
  return {
    summary: buildKeywordGroupDetail({
      group,
      matched,
      capped,
      metricsByQuery: new Map(),
    }),
    capped,
  };
}

/**
 * GET /api/projects/[cuid]/search-performance/groups. `google` is the keyword
 * group list unchanged; `bing` and `all` sum the member queries of each group
 * over Bing's whole weeks and, for `all`, over both sources.
 */
export async function getSearchPerformanceGroups(
  userId: string,
  projectCuid: string,
  filters: ProjectPerformanceRequestFilters,
  source: SearchPerformanceSource,
): Promise<CombinedGroupListResult> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  if (source === "google") return listKeywordGroups(project.id, filters);

  const includeGoogle = source === "all";
  const [groups, { meta, window }] = await Promise.all([
    loadKeywordGroupsWithRules(project.id),
    openBingWindow(project, filters),
  ]);
  if (groups.length === 0) {
    return { groups: [], bing: meta };
  }

  const candidates = await loadKeywordQueryCandidates(project.id);

  if (!window?.bounds) {
    const emptyWindowGroups = includeGoogle
      ? (
          await listKeywordGroups(project.id, filters, comparisonOf(filters), {
            groups,
            candidates,
          })
        ).groups
      : groups
          .map((group) =>
            combineGroup({
              group: buildBingBaseGroupSummary(group, candidates).summary,
              includeGoogle: false,
              bing: null,
              bingPrevious: null,
              bingTrend: null,
            }),
          )
          .sort((a, b) => b.clicks - a.clicks || a.name.localeCompare(b.name));
    return { groups: emptyWindowGroups, bing: meta };
  }

  const rowsIn = (bounds: { from: string; to: string } | null) =>
    bounds
      ? buildQueryGroupRows(
          window.siteId,
          project.id,
          bounds,
          groups,
          COMBINED_ROW_CAP,
          candidates,
        )
      : Promise.resolve([]);

  /* Google's deltas run over the same compare range as Bing's. On `bing`, skip
     GSC hypertable scans entirely while preserving id, name, rules, ruleTree,
     and capped from the project's rules + preloaded candidates. */
  const [baseGroups, now, previous, trendLast, trendBefore] = await Promise.all(
    [
      includeGoogle
        ? listKeywordGroups(project.id, filters, comparisonOf(filters), {
            groups,
            candidates,
          }).then((result) => result.groups)
        : Promise.resolve(
            groups.map(
              (group) => buildBingBaseGroupSummary(group, candidates).summary,
            ),
          ),
      rowsIn(window.bounds),
      rowsIn(window.compareBounds),
      rowsIn(window.trend?.last ?? null),
      rowsIn(window.trend?.before ?? null),
    ],
  );
  const byId = (rows: typeof now) =>
    new Map(rows.map((row) => [row.groupId, row]));
  const nowById = byId(now);
  const previousById = byId(previous);
  const lastById = byId(trendLast);
  const beforeById = byId(trendBefore);

  const combined = baseGroups
    .map((group) => {
      const b = nowById.get(group.id);
      const p = previousById.get(group.id);
      return combineGroup({
        group,
        includeGoogle,
        bing: b ? sideOf(b) : null,
        bingPrevious: p ? sideOf(p) : null,
        bingTrend: trendBetween(
          lastById.get(group.id)?.position ?? null,
          beforeById.get(group.id)?.position ?? null,
        ),
      });
    })
    .sort((a, b) => b.clicks - a.clicks || a.name.localeCompare(b.name));
  return { groups: combined, bing: meta };
}

const emptyDetailParts = () => aggregateProjectQueryDetail([], [], []);

function memberSides(sums: MemberSums | undefined) {
  if (!sums) return null;
  return {
    clicks: sums.clicks,
    impressions: sums.impressions,
    position: weightedPosition(sums.positions),
  };
}

/**
 * GET /api/projects/[cuid]/search-performance/groups/[groupId]. The figures,
 * the member table and the changes combine like the list; the daily trend,
 * the page coverage and the ranking pages are Search Console's and are empty
 * for `bing`.
 */
export async function getSearchPerformanceGroupDetail(
  userId: string,
  projectCuid: string,
  groupCuid: string,
  filters: ProjectPerformanceRequestFilters,
  source: SearchPerformanceSource,
): Promise<CombinedGroupDetailResult> {
  if (source === "google") {
    return getKeywordGroupDetail(userId, projectCuid, groupCuid, filters);
  }

  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const record = await loadKeywordGroupByCuid(project.id, groupCuid);
  if (!record) throw new ServiceError(404, "Keyword group not found");

  const includeGoogle = source === "all";

  let googleDetail: KeywordGroupDetailResponse | null = null;
  let candidates: readonly KeywordQueryCandidate[];
  let baseGroup: KeywordGroupSummary;
  let capped: boolean;
  let meta: SearchPerformanceBingMeta;
  let window: BingWindow | null;

  if (includeGoogle) {
    const [googleResult, bingOpen] = await Promise.all([
      getKeywordGroupDetailForProject(
        project.id,
        groupCuid,
        filters,
        undefined,
        { group: record },
      ),
      openBingWindow(project, filters),
    ]);
    googleDetail = googleResult.detail;
    candidates = googleResult.candidates;
    meta = bingOpen.meta;
    window = bingOpen.window;
    if (!googleDetail.group) {
      throw new ServiceError(404, "Keyword group not found");
    }
    capped = googleDetail.capped;
    baseGroup = {
      ...googleDetail.group,
      deltaClicks:
        googleDetail.group.clicks - googleResult.comparisonTotals.clicks,
      deltaImpressions:
        googleDetail.group.impressions -
        googleResult.comparisonTotals.impressions,
    };
  } else {
    const [loadedCandidates, bingOpen] = await Promise.all([
      loadKeywordQueryCandidates(project.id),
      openBingWindow(project, filters),
    ]);
    candidates = loadedCandidates;
    meta = bingOpen.meta;
    window = bingOpen.window;
    const base = buildBingBaseGroupSummary(record, candidates);
    baseGroup = base.summary;
    capped = base.capped;
  }

  const withoutGoogle = (
    group: KeywordGroupSummary | null,
  ): CombinedGroupDetailResult => {
    const empty = emptyDetailParts();
    return {
      group,
      members: [],
      capped,
      trend: [],
      deltas: empty.deltas,
      coverage: empty.coverage,
      pages: [],
      bestPage: null,
      lastDate: null,
      bing: meta,
    };
  };

  if (!window?.bounds) {
    if (includeGoogle) return { ...googleDetail!, bing: meta };
    return withoutGoogle(
      combineGroup({
        group: baseGroup,
        includeGoogle: false,
        bing: null,
        bingPrevious: null,
        bingTrend: null,
      }),
    );
  }

  /* Only `now.universe` is matched against the group rules; `previous`,
     `trendLast`, and `trendBefore` only contribute `sums` lookups. */
  const sumsIn = (
    bounds: { from: string; to: string } | null,
    includeUniverse: boolean,
  ) =>
    bounds
      ? collectBingQuerySums(
          window.siteId,
          project.id,
          bounds,
          COMBINED_ROW_CAP,
          candidates,
          { includeUniverse },
        )
      : Promise.resolve(null);
  const [now, previous, trendLast, trendBefore] = await Promise.all([
    sumsIn(window.bounds, true),
    sumsIn(window.compareBounds, false),
    sumsIn(window.trend?.last ?? null, false),
    sumsIn(window.trend?.before ?? null, false),
  ]);
  const { matched } = matchGroupQueries(record, now!.universe);
  const rowOf = (side: typeof now) =>
    side
      ? groupRow(
          groupCuid,
          record.name,
          matched.map((member) => side.sums.get(member.normalizedQuery)),
        )
      : null;
  const bingNow = rowOf(now)!;
  const bingBefore = rowOf(previous);
  const group = combineGroup({
    group: baseGroup,
    includeGoogle,
    bing: sideOf(bingNow),
    bingPrevious: bingBefore ? sideOf(bingBefore) : null,
    bingTrend: trendBetween(
      rowOf(trendLast)?.position ?? null,
      rowOf(trendBefore)?.position ?? null,
    ),
  });

  const googleMembers = new Map(
    (includeGoogle && googleDetail ? googleDetail.members : []).map(
      (member) => [normalizeProjectKeywordQuery(member.query), member],
    ),
  );
  const positionOf = (side: typeof now, key: string) =>
    weightedPosition(side?.sums.get(key)?.positions ?? []);
  const members: CombinedMemberRow[] = matched
    .map((candidate) => {
      const key = candidate.normalizedQuery;
      const g = googleMembers.get(key) ?? null;
      return combineMember({
        id: g?.id ?? candidate.cuid,
        query: candidate.query,
        google: g
          ? {
              clicks: g.clicks,
              impressions: g.impressions,
              position: g.position,
              change: g.change,
            }
          : null,
        bing: memberSides(now!.sums.get(key)),
        /* A candidate Bing alone reports has no Search Console detail page. */
        bingOnly: !g && candidate.cuid === candidate.normalizedQuery,
        bingTrend: trendBetween(
          positionOf(trendLast, key),
          positionOf(trendBefore, key),
        ),
      });
    })
    .sort((a, b) => b.clicks - a.clicks);

  /* The deltas run over the compare range for both sources: the clicks and
     impressions of the group (Google's compare-range deltas plus Bing's), the
     position from Google's detail delta and Bing's compare-range position. */
  const previousClicks = group.clicks - (group.deltaClicks ?? 0);
  const previousImpressions = group.impressions - (group.deltaImpressions ?? 0);
  const googlePreviousPosition =
    includeGoogle && googleDetail && baseGroup.position !== null
      ? baseGroup.position - googleDetail.deltas.position
      : null;
  const previousPosition = combinePosition([
    googlePreviousPosition !== null
      ? {
          position: googlePreviousPosition,
          impressions: Math.max(
            baseGroup.impressions - (baseGroup.deltaImpressions ?? 0),
            0,
          ),
        }
      : null,
    bingBefore
      ? { position: bingBefore.position, impressions: bingBefore.impressions }
      : null,
  ]);
  const deltas = {
    clicks: percentOrNull(group.clicks, previousClicks),
    impressions: percentOrNull(group.impressions, previousImpressions),
    ctr:
      Math.round(
        (group.ctr - ctrOf(previousClicks, previousImpressions)) * 100,
      ) / 100,
    position:
      group.position !== null && previousPosition !== null
        ? Math.round((group.position - previousPosition) * 10) / 10
        : 0,
  };

  return {
    group,
    members,
    capped,
    trend: includeGoogle && googleDetail ? googleDetail.trend : [],
    deltas,
    coverage:
      includeGoogle && googleDetail
        ? googleDetail.coverage
        : emptyDetailParts().coverage,
    pages: includeGoogle && googleDetail ? googleDetail.pages : [],
    bestPage: includeGoogle && googleDetail ? googleDetail.bestPage : null,
    lastDate: includeGoogle && googleDetail ? googleDetail.lastDate : null,
    bing: meta,
  };
}
