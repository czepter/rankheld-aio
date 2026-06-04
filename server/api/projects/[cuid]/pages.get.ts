import { db } from "#server/db";
import {
  projects,
  pages as projectPages,
  projectGscProperties,
  gscDailyPage,
  gscDailyPageCountry,
} from "#server/db/schema.postgres";
import { and, eq, gte, inArray } from "drizzle-orm";
import { auth } from "#server/utils/auth";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import {
  aggregateProjectPages,
  filterProjectPagesByHttpStatus,
  normalizeProjectPageHttpStatusFilter,
  summarizeProjectPages,
} from "#server/utils/project-pages";
import type { ProjectPageIdentity } from "#server/utils/project-pages";

type ProjectRow = {
  id: number;
};

type PropertyRow = {
  id: number;
};

type DailyPageRow = {
  pageId?: number | null;
  pageUrl: string;
  clicks: number;
  impressions: number;
  position: number;
};

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  const filters = getProjectPerformanceRequestFilters(event);
  const httpStatusFilter = normalizeProjectPageHttpStatusFilter(
    getQuery(event).httpStatus,
  );

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { cuid } = getRouterParams(event);

  const projectRows = await db
    .select()
    .from(projects)
    .where(
      and(
        eq(projects.cuid, cuid as string),
        eq(projects.userId, session.user.id),
      ),
    )
    .limit(1)
    .execute();

  if (projectRows.length === 0) {
    throw createError({ statusCode: 404 });
  }

  const project = projectRows[0] as ProjectRow;

  const propertyRows = await db
    .select()
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, project.id))
    .execute();

  const typedPropertyRows = propertyRows as PropertyRow[];
  const propertyIds = typedPropertyRows.map((p) => p.id);

  const pageIdentityRows = await db
    .select()
    .from(projectPages)
    .where(eq(projectPages.projectId, project.id))
    .execute();
  const pageIdentities: ProjectPageIdentity[] = pageIdentityRows.map(
    (page) => ({
      id: page.id,
      cuid: page.cuid,
      url: page.url,
      statusCode: page.statusCode,
    }),
  );

  if (propertyIds.length === 0) {
    return {
      pages: filterProjectPagesByHttpStatus(
        [],
        pageIdentities,
        httpStatusFilter,
      ),
      summary: summarizeProjectPages([], pageIdentities),
    };
  }

  const pageRows =
    filters.country === "all"
      ? await db
          .select()
          .from(gscDailyPage)
          .where(
            and(
              inArray(gscDailyPage.projectGscPropertyId, propertyIds),
              gte(gscDailyPage.date, filters.since),
            ),
          )
          .execute()
      : await db
          .select()
          .from(gscDailyPageCountry)
          .where(
            and(
              inArray(gscDailyPageCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyPageCountry.date, filters.since),
              eq(gscDailyPageCountry.country, filters.country),
            ),
          )
          .execute();

  const typedPageRows = pageRows as DailyPageRow[];
  const performancePages = aggregateProjectPages(typedPageRows, pageIdentities);
  const pages = filterProjectPagesByHttpStatus(
    performancePages,
    pageIdentities,
    httpStatusFilter,
  );

  return {
    pages,
    summary: summarizeProjectPages(performancePages, pageIdentities),
  };
});
