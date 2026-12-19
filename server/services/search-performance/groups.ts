import {
  weightedPosition,
  wholeWeekAnchorBounds,
} from "#server/services/bing/aggregate";
import {
  buildQueryGroupRows,
  collectBingQuerySums,
  excludedReason,
  groupRow,
  loadContext,
  loadWeeks,
  NO_WEEKS,
  toWeeks,
  type MemberSums,
} from "#server/services/bing/read";
import { ServiceError } from "#server/services/errors";
import { getKeywordGroupDetail } from "#server/services/groups/keyword-group-detail";
import { listKeywordGroups } from "#server/services/groups/keyword-group-list";
import {
  loadKeywordGroupByCuid,
  loadKeywordGroupsWithRules,
  matchGroupQueries,
} from "#server/services/groups/keyword-group-shared";
import { requireOwnedProject } from "#server/services/projects/ownership";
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
  ctrOf,
  percentOrNull,
  type BingGroupSide,
  type CombinedMemberRow,
} from "./merge";
import { NO_BING } from "./queries";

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
};

/** The Bing side of a request, or why there is none. */
async function openBingWindow(
  userId: string,
  projectCuid: string,
  filters: ProjectPerformanceRequestFilters,
): Promise<{ meta: SearchPerformanceBingMeta; window: BingWindow | null }> {
  const context = await loadContext(userId, projectCuid);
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
  const meta: SearchPerformanceBingMeta = {
    ...base,
    excludedReason: null,
    weeks: toWeeks(await loadWeeks(siteId, filters.startDate, filters.endDate)),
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
  const project = await requireOwnedProject(userId, projectCuid);
  const google = await listKeywordGroups(project.id, filters);
  if (source === "google") return google;

  const { meta, window } = await openBingWindow(userId, projectCuid, filters);
  const includeGoogle = source === "all";
  if (!window?.bounds || google.groups.length === 0) {
    return {
      groups: includeGoogle
        ? google.groups
        : google.groups.map((group) =>
            combineGroup({
              group,
              includeGoogle: false,
              bing: null,
              bingPrevious: null,
            }),
          ),
      bing: meta,
    };
  }

  const groups = await loadKeywordGroupsWithRules(project.id);
  const [now, previous] = await Promise.all([
    buildQueryGroupRows(window.siteId, project.id, window.bounds, groups),
    window.compareBounds
      ? buildQueryGroupRows(
          window.siteId,
          project.id,
          window.compareBounds,
          groups,
        )
      : Promise.resolve([]),
  ]);
  const nowById = new Map(now.map((row) => [row.groupId, row]));
  const previousById = new Map(previous.map((row) => [row.groupId, row]));

  const combined = google.groups
    .map((group) => {
      const b = nowById.get(group.id);
      const p = previousById.get(group.id);
      return combineGroup({
        group,
        includeGoogle,
        bing: b ? sideOf(b) : null,
        bingPrevious: p ? sideOf(p) : null,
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
  const googleDetail = await getKeywordGroupDetail(
    userId,
    projectCuid,
    groupCuid,
    filters,
  );
  if (source === "google") return googleDetail;

  const project = await requireOwnedProject(userId, projectCuid);
  const includeGoogle = source === "all";
  const { meta, window } = await openBingWindow(userId, projectCuid, filters);

  const withoutGoogle = (
    group: KeywordGroupSummary | null,
  ): CombinedGroupDetailResult => {
    const empty = emptyDetailParts();
    return {
      group,
      members: [],
      capped: googleDetail.capped,
      trend: [],
      deltas: empty.deltas,
      coverage: empty.coverage,
      pages: [],
      bestPage: null,
      lastDate: null,
      bing: meta,
    };
  };

  const listed = (await listKeywordGroups(project.id, filters)).groups.find(
    (item) => item.id === groupCuid,
  );
  const baseGroup = listed ?? googleDetail.group;
  if (!baseGroup) throw new ServiceError(404, "Keyword group not found");

  if (!window?.bounds) {
    if (includeGoogle) return { ...googleDetail, bing: meta };
    return withoutGoogle(
      combineGroup({
        group: baseGroup,
        includeGoogle: false,
        bing: null,
        bingPrevious: null,
      }),
    );
  }

  const record = await loadKeywordGroupByCuid(project.id, groupCuid);
  if (!record) throw new ServiceError(404, "Keyword group not found");
  const [now, previous] = await Promise.all([
    collectBingQuerySums(window.siteId, project.id, window.bounds),
    window.compareBounds
      ? collectBingQuerySums(window.siteId, project.id, window.compareBounds)
      : Promise.resolve(null),
  ]);
  const { matched } = matchGroupQueries(record, now.universe);
  const bingNow = groupRow(
    groupCuid,
    record.name,
    matched.map((member) => now.sums.get(member.normalizedQuery)),
  );
  const bingBefore = previous
    ? groupRow(
        groupCuid,
        record.name,
        matched.map((member) => previous.sums.get(member.normalizedQuery)),
      )
    : null;
  const group = combineGroup({
    group: baseGroup,
    includeGoogle,
    bing: sideOf(bingNow),
    bingPrevious: bingBefore ? sideOf(bingBefore) : null,
  });

  const googleMembers = new Map(
    (includeGoogle ? googleDetail.members : []).map((member) => [
      normalizeProjectKeywordQuery(member.query),
      member,
    ]),
  );
  const members: CombinedMemberRow[] = matched
    .map((candidate) => {
      const key = candidate.normalizedQuery;
      const g = googleMembers.get(key) ?? null;
      const before = previous?.sums.get(key);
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
        bing: memberSides(now.sums.get(key)),
        bingPrevious: before
          ? {
              impressions: before.impressions,
              position: weightedPosition(before.positions),
            }
          : null,
      });
    })
    .sort((a, b) => b.clicks - a.clicks);

  const previousClicks = group.clicks - (group.deltaClicks ?? 0);
  const previousImpressions = group.impressions - (group.deltaImpressions ?? 0);
  const deltas = {
    clicks: percentOrNull(group.clicks, previousClicks),
    impressions: percentOrNull(group.impressions, previousImpressions),
    ctr:
      Math.round(
        (group.ctr - ctrOf(previousClicks, previousImpressions)) * 100,
      ) / 100,
    position: group.change === null ? 0 : Math.round(-group.change * 10) / 10,
  };

  return {
    group,
    members,
    capped: googleDetail.capped,
    trend: includeGoogle ? googleDetail.trend : [],
    deltas,
    coverage: includeGoogle
      ? googleDetail.coverage
      : emptyDetailParts().coverage,
    pages: includeGoogle ? googleDetail.pages : [],
    bestPage: includeGoogle ? googleDetail.bestPage : null,
    lastDate: includeGoogle ? googleDetail.lastDate : null,
    bing: meta,
  };
}
