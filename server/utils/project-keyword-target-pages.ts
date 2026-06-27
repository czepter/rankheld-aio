import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  gscDailyQueryPage,
  keywordQueries,
  pages as projectPages,
  projectGscProperties,
  projects,
} from "#server/db/schema.postgres";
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

type KeywordQueryTargetPageArgs = {
  userId: string;
  projectCuid: string;
  keywordQueryCuidOrText: string;
  targetPageCuid: string;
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

async function resolveProjectAndKeywordQueryForUser({
  userId,
  projectCuid,
  keywordQueryCuidOrText,
}: Pick<
  KeywordQueryTargetPageArgs,
  "keywordQueryCuidOrText" | "projectCuid" | "userId"
>) {
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.cuid, projectCuid), eq(projects.userId, userId)))
    .limit(1);

  if (!project) throw createError({ statusCode: 404 });

  const rawQueryText = decodeRouteParam(keywordQueryCuidOrText);
  const normalizedQuery = normalizeProjectKeywordQuery(rawQueryText);

  const [keywordQueryByCuid] = await db
    .select()
    .from(keywordQueries)
    .where(
      and(
        eq(keywordQueries.projectId, project.id),
        eq(keywordQueries.cuid, keywordQueryCuidOrText),
      ),
    )
    .limit(1);
  let keywordQuery = keywordQueryByCuid;

  if (!keywordQuery) {
    const [keywordQueryByText] = await db
      .select()
      .from(keywordQueries)
      .where(
        and(
          eq(keywordQueries.projectId, project.id),
          eq(keywordQueries.normalizedQuery, normalizedQuery),
        ),
      )
      .limit(1);
    keywordQuery = keywordQueryByText;
  }

  if (!keywordQuery) throw createError({ statusCode: 404 });
  if (keywordQuery.normalizedQuery === UNASSIGNED_KEYWORD_NORMALIZED_QUERY) {
    throw createError({
      statusCode: 400,
      statusMessage: "Synthetic unassigned keywords cannot have target pages",
    });
  }

  return { keywordQuery, project };
}

export async function setKeywordQueryTargetPageForUser({
  userId,
  projectCuid,
  keywordQueryCuidOrText,
  targetPageCuid,
  filters,
}: KeywordQueryTargetPageArgs) {
  const { keywordQuery, project } = await resolveProjectAndKeywordQueryForUser({
    userId,
    projectCuid,
    keywordQueryCuidOrText,
  });

  const [targetPageRow] = await db
    .select({
      id: projectPages.id,
      cuid: projectPages.cuid,
      url: projectPages.url,
    })
    .from(projectPages)
    .where(
      and(
        eq(projectPages.projectId, project.id),
        eq(projectPages.cuid, targetPageCuid),
      ),
    )
    .limit(1);

  if (!targetPageRow) throw createError({ statusCode: 404 });

  const [updatedKeywordQuery] = await db
    .update(keywordQueries)
    .set({
      targetPageId: targetPageRow.id,
      targetPageUrl: null,
      updatedAt: new Date(),
    })
    .where(eq(keywordQueries.id, keywordQuery.id))
    .returning();

  if (!updatedKeywordQuery) throw createError({ statusCode: 500 });

  const dateRange = filters ?? getProjectPerformanceDefaultDateRange();
  const propertyRows = await db
    .select({ id: projectGscProperties.id })
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, project.id));
  const propertyIds = propertyRows.map((row) => row.id);
  const rankingRows =
    propertyIds.length === 0
      ? []
      : await db
          .select({
            pageId: sql<number | null>`MAX(${gscDailyQueryPage.pageId})`,
            pageUrl: gscDailyQueryPage.pageUrl,
            clicks: sql<number>`SUM(${gscDailyQueryPage.clicks})`,
            impressions: sql<number>`SUM(${gscDailyQueryPage.impressions})`,
            position: sql<
              number | null
            >`SUM(${gscDailyQueryPage.position} * CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END) * 1.0 / NULLIF(SUM(CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END), 0)`,
          })
          .from(gscDailyQueryPage)
          .where(
            and(
              inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
              gte(gscDailyQueryPage.date, dateRange.startDate),
              lte(gscDailyQueryPage.date, dateRange.endDate),
              eq(gscDailyQueryPage.query, updatedKeywordQuery.query),
            ),
          )
          .groupBy(gscDailyQueryPage.pageUrl);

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

export async function clearKeywordQueryTargetPageForUser({
  userId,
  projectCuid,
  keywordQueryCuidOrText,
}: Pick<
  KeywordQueryTargetPageArgs,
  "keywordQueryCuidOrText" | "projectCuid" | "userId"
>) {
  const { keywordQuery } = await resolveProjectAndKeywordQueryForUser({
    userId,
    projectCuid,
    keywordQueryCuidOrText,
  });

  const [updatedKeywordQuery] = await db
    .update(keywordQueries)
    .set({
      targetPageId: null,
      targetPageUrl: null,
      updatedAt: new Date(),
    })
    .where(eq(keywordQueries.id, keywordQuery.id))
    .returning();

  if (!updatedKeywordQuery) throw createError({ statusCode: 500 });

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
