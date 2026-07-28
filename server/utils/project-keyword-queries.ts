import { db } from "#server/db";
import {
  gscDailyQuery,
  gscDailyQueryPage,
  keywordQueries,
  projectGscProperties,
} from "#server/db/schema.postgres";
import { eq, inArray, sql } from "drizzle-orm";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";

export type ProjectKeywordQuerySourceRow = {
  query: string;
  date: string;
};

export type ProjectKeywordQueryPageSourceRow = ProjectKeywordQuerySourceRow & {
  pageId: number | null;
  pageUrl: string;
  clicks: number;
  impressions: number;
  position: number;
};

export type ProjectKeywordQueryMetadata = {
  query: string;
  normalizedQuery: string;
  firstSeenDate: string;
  lastSeenDate: string;
  targetPageId: number | null;
  targetPageUrl: string | null;
};

type AggregatedKeywordQueryRow = {
  query: string;
  firstSeenDate: string;
  lastSeenDate: string;
};

type AggregatedKeywordQueryPageRow = AggregatedKeywordQueryRow & {
  pageId: number | null;
  pageUrl: string;
  clicks: number;
  impressions: number;
  position: number;
};

export type ProjectKeywordQueryRecord = typeof keywordQueries.$inferSelect;

type KeywordBucket = {
  query: string;
  normalizedQuery: string;
  firstSeenDate: string;
  lastSeenDate: string;
  pages: Map<string, TargetPageBucket>;
};

type TargetPageBucket = {
  pageId: number | null;
  pageUrl: string;
  clicks: number;
  impressions: number;
  weightedPositionTotal: number;
  weightTotal: number;
  lastSeenDate: string;
};

export function buildProjectKeywordQueryMetadata(args: {
  queryRows: ProjectKeywordQuerySourceRow[];
  queryPageRows: ProjectKeywordQueryPageSourceRow[];
}): ProjectKeywordQueryMetadata[] {
  const buckets = new Map<string, KeywordBucket>();

  const getBucket = (row: ProjectKeywordQuerySourceRow) => {
    const normalizedQuery = normalizeProjectKeywordQuery(row.query);
    if (!normalizedQuery) return null;

    let bucket = buckets.get(normalizedQuery);
    if (!bucket) {
      bucket = {
        query: row.query.trim().replace(/\s+/g, " "),
        normalizedQuery,
        firstSeenDate: row.date,
        lastSeenDate: row.date,
        pages: new Map(),
      };
      buckets.set(normalizedQuery, bucket);
    }

    if (row.date < bucket.firstSeenDate) {
      bucket.firstSeenDate = row.date;
      bucket.query = row.query.trim().replace(/\s+/g, " ");
    }
    if (row.date > bucket.lastSeenDate) {
      bucket.lastSeenDate = row.date;
    }

    return bucket;
  };

  for (const row of args.queryRows) {
    getBucket(row);
  }

  for (const row of args.queryPageRows) {
    const bucket = getBucket(row);
    if (!bucket || !row.pageUrl) continue;

    const pageKey =
      typeof row.pageId === "number"
        ? `id:${row.pageId}`
        : `url:${row.pageUrl}`;
    let page = bucket.pages.get(pageKey);
    if (!page) {
      page = {
        pageId: row.pageId,
        pageUrl: row.pageUrl,
        clicks: 0,
        impressions: 0,
        weightedPositionTotal: 0,
        weightTotal: 0,
        lastSeenDate: row.date,
      };
      bucket.pages.set(pageKey, page);
    }

    const impressions = row.impressions || 0;
    const weight = Math.max(impressions, 1);
    page.clicks += row.clicks || 0;
    page.impressions += impressions;
    page.weightedPositionTotal += (row.position || 0) * weight;
    page.weightTotal += weight;
    if (row.date > page.lastSeenDate) {
      page.lastSeenDate = row.date;
    }
  }

  return Array.from(buckets.values())
    .map((bucket) => {
      const targetPage = Array.from(bucket.pages.values()).sort(
        compareTargetPages,
      )[0];

      return {
        query: bucket.query,
        normalizedQuery: bucket.normalizedQuery,
        firstSeenDate: bucket.firstSeenDate,
        lastSeenDate: bucket.lastSeenDate,
        targetPageId: targetPage?.pageId ?? null,
        targetPageUrl: targetPage?.pageUrl ?? null,
      };
    })
    .sort((a, b) => a.normalizedQuery.localeCompare(b.normalizedQuery));
}

function compareTargetPages(a: TargetPageBucket, b: TargetPageBucket) {
  const clicksComparison = b.clicks - a.clicks;
  if (clicksComparison !== 0) return clicksComparison;

  const impressionsComparison = b.impressions - a.impressions;
  if (impressionsComparison !== 0) return impressionsComparison;

  const positionComparison = averagePosition(a) - averagePosition(b);
  if (positionComparison !== 0) return positionComparison;

  return b.lastSeenDate.localeCompare(a.lastSeenDate);
}

function averagePosition(page: TargetPageBucket) {
  return page.weightTotal > 0
    ? page.weightedPositionTotal / page.weightTotal
    : Number.POSITIVE_INFINITY;
}

export async function refreshProjectKeywordQueriesFromGsc(args: {
  projectId: number;
  propertyIds: number[];
}): Promise<ProjectKeywordQueryRecord[]> {
  if (args.propertyIds.length === 0) return [];

  const queryRows = (await db
    .select({
      query: sql<string>`${gscDailyQuery.query}`,
      firstSeenDate: sql<string>`MIN(${gscDailyQuery.date})`,
      lastSeenDate: sql<string>`MAX(${gscDailyQuery.date})`,
    })
    .from(gscDailyQuery)
    .where(inArray(gscDailyQuery.projectGscPropertyId, args.propertyIds))
    .groupBy(sql`${gscDailyQuery.query}`)
    .execute()) as AggregatedKeywordQueryRow[];

  const queryPageRows = (await db
    .select({
      query: sql<string>`${gscDailyQueryPage.query}`,
      firstSeenDate: sql<string>`MIN(${gscDailyQueryPage.date})`,
      lastSeenDate: sql<string>`MAX(${gscDailyQueryPage.date})`,
      pageId: sql<number | null>`MAX(${gscDailyQueryPage.pageId})`,
      pageUrl: sql<string>`${gscDailyQueryPage.pageUrl}`,
      clicks: sql<number>`SUM(${gscDailyQueryPage.clicks})`,
      impressions: sql<number>`SUM(${gscDailyQueryPage.impressions})`,
      position: sql<number>`
        SUM(${gscDailyQueryPage.position} * CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END) * 1.0 /
        NULLIF(SUM(CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END), 0)
      `,
    })
    .from(gscDailyQueryPage)
    .where(inArray(gscDailyQueryPage.projectGscPropertyId, args.propertyIds))
    .groupBy(sql`${gscDailyQueryPage.query}`, sql`${gscDailyQueryPage.pageUrl}`)
    .execute()) as AggregatedKeywordQueryPageRow[];

  const sourceRows = [
    ...expandAggregatedSourceRows(queryRows),
    ...expandAggregatedSourceRows(queryPageRows),
  ];
  const targetRows = queryPageRows.map((row) => ({
    query: row.query,
    date: row.lastSeenDate,
    pageId: row.pageId,
    pageUrl: row.pageUrl,
    clicks: Number(row.clicks ?? 0),
    impressions: Number(row.impressions ?? 0),
    position: Number(row.position ?? 0),
  }));
  const metadata = buildProjectKeywordQueryMetadata({
    queryRows: sourceRows,
    queryPageRows: targetRows,
  });

  for (const metadataChunk of chunk(metadata, 500)) {
    await db
      .insert(keywordQueries)
      .values(
        metadataChunk.map((row: ProjectKeywordQueryMetadata) => ({
          projectId: args.projectId,
          query: row.query,
          normalizedQuery: row.normalizedQuery,
          firstSeenDate: row.firstSeenDate,
          lastSeenDate: row.lastSeenDate,
          // buildProjectKeywordQueryMetadata resolves these from
          // gsc_daily_query_page (the best-performing page for the query), and
          // until now they were computed and then thrown away — every row kept
          // target_page_id/target_page_url null even when a match existed.
          targetPageId: row.targetPageId,
          targetPageUrl: row.targetPageUrl,
        })),
      )
      .onConflictDoUpdate({
        target: [
          keywordQueries.projectId,
          keywordQueries.normalizedQuery,
        ] as never,
        set: {
          query: sql.raw(`EXCLUDED.query`),
          firstSeenDate: sql.raw(`EXCLUDED.first_seen_date`),
          lastSeenDate: sql.raw(`EXCLUDED.last_seen_date`),
          updatedAt: sql`now()`,
          // target_page_id/target_page_url are deliberately NOT updated here.
          //
          // They are user-owned: the keyword-target-pages feature lets someone
          // set or clear a query's target page explicitly, through
          // updateKeywordQueryTargetPage. Refreshing them from GSC on every
          // sync would silently overwrite that choice on the next cron tick,
          // which would be a worse bug than the one being fixed.
          //
          // So the derived value seeds the row on first insert and is never
          // imposed afterwards. A user's explicit choice wins, and so does an
          // explicit clear.
        },
      })
      .execute();
  }

  return db
    .select()
    .from(keywordQueries)
    .where(eq(keywordQueries.projectId, args.projectId))
    .execute();
}

export async function refreshProjectKeywordQueriesForProject(
  projectId: number,
) {
  const propertyRows = await db
    .select({ id: sql<number>`${projectGscProperties.id}` })
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, projectId))
    .execute();

  return refreshProjectKeywordQueriesFromGsc({
    projectId,
    propertyIds: propertyRows.map((row) => row.id),
  });
}

export async function getProjectKeywordQueriesByNormalizedQuery(args: {
  projectId: number;
}) {
  const rows = await db
    .select()
    .from(keywordQueries)
    .where(eq(keywordQueries.projectId, args.projectId))
    .execute();

  return new Map(rows.map((row) => [row.normalizedQuery, row]));
}

function expandAggregatedSourceRows(rows: AggregatedKeywordQueryRow[]) {
  return rows.flatMap((row) =>
    row.firstSeenDate === row.lastSeenDate
      ? [{ query: row.query, date: row.firstSeenDate }]
      : [
          { query: row.query, date: row.firstSeenDate },
          { query: row.query, date: row.lastSeenDate },
        ],
  );
}

function chunk<T>(values: T[], size: number) {
  const chunks: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size));
  }
  return chunks;
}
