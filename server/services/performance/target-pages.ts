import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as targetPageRepo from "#server/repositories/keyword-target-page.repo";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  getProjectPerformanceDefaultDateRange,
  type ProjectPerformanceRequestFilters,
} from "#server/utils/project-performance-filters";
import type {
  KeywordTargetPageDto,
  KeywordTargetRankingPage,
  KeywordTargetStatus,
} from "~~/shared/types/keyword-target-pages";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import { UNASSIGNED_KEYWORD_NORMALIZED_QUERY } from "~~/shared/utils/project-unassigned-keyword";

/**
 * Relocated from server/utils/project-keyword-target-pages.ts (sub-project 3,
 * Task 6) with database calls routed through
 * server/repositories/keyword-target-page.repo.ts and
 * server/repositories/gsc-property.repo.ts. The pure helpers
 * (`isTargetPageRow`, `bestRankingPageForTargetStatus`,
 * `computeKeywordTargetStatus`) are unchanged. The only behavioral
 * difference: a missing/unowned project or keyword query now throws
 * `ServiceError` instead of calling Nitro's `createError` directly, because
 * services are transport-agnostic. Adapters translate `ServiceError` back
 * into `createError`.
 *
 * server/utils/project-keyword-target-pages.ts was retired in Task 7 —
 * server/utils/mcp/tools/handlers.ts and its former unit/endpoint tests now
 * point at this service instead.
 */

type KeywordQueryTargetPageArgs = {
  filters?: Pick<ProjectPerformanceRequestFilters, "endDate" | "startDate">;
};

function normalizeUrl(value: string) {
  return value.trim().replace(/\/+$/, "");
}

type RankedKeywordTargetPage = KeywordTargetRankingPage & { position: number };

function hasFinitePosition(
  page: KeywordTargetRankingPage,
): page is RankedKeywordTargetPage {
  return typeof page.position === "number" && Number.isFinite(page.position);
}

export function isTargetPageRow(
  row: Pick<KeywordTargetRankingPage, "id" | "url">,
  targetPage: KeywordTargetPageDto | null,
) {
  if (!targetPage) return false;
  if (row.id && targetPage.id && row.id === targetPage.id) return true;
  return normalizeUrl(row.url) === normalizeUrl(targetPage.url);
}

export function bestRankingPageForTargetStatus(
  pages: KeywordTargetRankingPage[],
) {
  const rankedPages = pages.filter(hasFinitePosition);
  if (rankedPages.length === 0) return null;

  return [...rankedPages].sort((left, right) => {
    if (left.position !== right.position) return left.position - right.position;
    return (
      (right.impressions ?? 0) - (left.impressions ?? 0) ||
      (right.clicks ?? 0) - (left.clicks ?? 0)
    );
  })[0]!;
}

export function computeKeywordTargetStatus(
  targetPage: KeywordTargetPageDto | null,
  rankingPages: KeywordTargetRankingPage[],
): KeywordTargetStatus {
  if (!targetPage) return "unset";
  const bestPage = bestRankingPageForTargetStatus(rankingPages);
  if (!bestPage) return "mismatch";
  return isTargetPageRow(bestPage, targetPage) ? "ok" : "mismatch";
}

function decodeRouteParam(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function finiteNumberOrNull(value: unknown) {
  const numericValue = Number(value);
  return Number.isFinite(numericValue) ? numericValue : null;
}

/** A keyword query of the project, by its cuid or by its query text. */
export async function findKeywordQuery(
  projectId: number,
  keywordQueryCuidOrText: string,
) {
  const normalizedQuery = normalizeProjectKeywordQuery(
    decodeRouteParam(keywordQueryCuidOrText),
  );
  return (
    (await targetPageRepo.findKeywordQueryByProjectAndCuid(
      projectId,
      keywordQueryCuidOrText,
    )) ??
    (await targetPageRepo.findKeywordQueryByProjectAndNormalizedQuery(
      projectId,
      normalizedQuery,
    ))
  );
}

async function resolveKeywordQueryForUser(
  userId: string,
  projectCuid: string,
  keywordQueryCuidOrText: string,
) {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.write",
  );

  const keywordQuery = await findKeywordQuery(
    project.id,
    keywordQueryCuidOrText,
  );

  if (!keywordQuery) throw new ServiceError(404, "Keyword query not found");
  if (keywordQuery.normalizedQuery === UNASSIGNED_KEYWORD_NORMALIZED_QUERY) {
    throw new ServiceError(
      400,
      "Synthetic unassigned keywords cannot have target pages",
    );
  }

  return { keywordQuery, project };
}

export async function setKeywordQueryTargetPageForUser(
  userId: string,
  projectCuid: string,
  keywordQueryCuidOrText: string,
  targetPageCuid: string,
  { filters }: KeywordQueryTargetPageArgs = {},
) {
  const { keywordQuery, project } = await resolveKeywordQueryForUser(
    userId,
    projectCuid,
    keywordQueryCuidOrText,
  );

  const targetPageRow = await targetPageRepo.findTargetPageByProjectAndCuid(
    project.id,
    targetPageCuid,
  );

  if (!targetPageRow) throw new ServiceError(404, "Target page not found");

  const updatedKeywordQuery = await targetPageRepo.updateKeywordQueryTargetPage(
    keywordQuery.id,
    {
      targetPageId: targetPageRow.id,
      targetPageUrl: null,
      updatedAt: new Date(),
    },
  );

  if (!updatedKeywordQuery) {
    throw new ServiceError(500, "Failed to update keyword query");
  }

  const dateRange = filters ?? getProjectPerformanceDefaultDateRange();
  const propertyRows = await gscPropertyRepo.findByProjectIds([project.id]);
  const propertyIds = propertyRows.map((row) => row.id);
  const rankingRows = await targetPageRepo.rankingRowsForQuery(
    propertyIds,
    dateRange.startDate,
    dateRange.endDate,
    updatedKeywordQuery.query,
  );

  const rankingPages: KeywordTargetRankingPage[] = rankingRows.map((row) => ({
    id: Number(row.pageId) === targetPageRow.id ? targetPageRow.cuid : null,
    url: row.pageUrl,
    clicks: Number(row.clicks),
    impressions: Number(row.impressions),
    position: finiteNumberOrNull(row.position),
  }));
  const targetPage = {
    id: targetPageRow.cuid,
    url: targetPageRow.url,
  };

  return {
    keywordQuery: {
      id: updatedKeywordQuery.cuid,
      firstSeenDate: updatedKeywordQuery.firstSeenDate,
      lastSeenDate: updatedKeywordQuery.lastSeenDate,
      targetPage,
    },
    targetPage,
    targetStatus: computeKeywordTargetStatus(targetPage, rankingPages),
  };
}

export async function clearKeywordQueryTargetPageForUser(
  userId: string,
  projectCuid: string,
  keywordQueryCuidOrText: string,
) {
  const { keywordQuery } = await resolveKeywordQueryForUser(
    userId,
    projectCuid,
    keywordQueryCuidOrText,
  );

  const updatedKeywordQuery = await targetPageRepo.updateKeywordQueryTargetPage(
    keywordQuery.id,
    {
      targetPageId: null,
      targetPageUrl: null,
      updatedAt: new Date(),
    },
  );

  if (!updatedKeywordQuery) {
    throw new ServiceError(500, "Failed to update keyword query");
  }

  return {
    keywordQuery: {
      id: updatedKeywordQuery.cuid,
      firstSeenDate: updatedKeywordQuery.firstSeenDate,
      lastSeenDate: updatedKeywordQuery.lastSeenDate,
      targetPage: null,
    },
    targetPage: null,
    targetStatus: "unset" as const,
  };
}
