import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as keywordQueryRepo from "#server/repositories/keyword-query.repo";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";

/**
 * GSC-driven keyword-query refresh, relocated from
 * server/utils/project-keyword-queries.ts. Two BullMQ processors
 * (server/workers/processors/gsc-backfill.ts,
 * server/workers/processors/gsc-incremental.ts) call
 * `refreshProjectKeywordQueriesForProject` after a sync; persistence is
 * routed through server/repositories/keyword-query.repo.ts.
 *
 * `buildProjectKeywordQueryMetadata` is moved verbatim (pure, no DB access).
 *
 * IMPORTANT contract, unchanged: this refresh derives `targetPageId`/
 * `targetPageUrl` per query (the strongest ranking page by
 * clicks/impressions/position) purely to compute `ProjectKeywordQueryMetadata`
 * for callers that want it, but `keywordQueryRepo.upsertKeywordQueriesChunk`
 * deliberately never writes those two columns — they are user-owned via the
 * keyword-target-pages feature. See that repo function's doc comment and
 * server/repositories/__tests__/keyword-query.repo.test.ts.
 */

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

export type ProjectKeywordQueryRecord = keywordQueryRepo.KeywordQueryRow;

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

export async function refreshProjectKeywordQueriesFromGsc(args: {
  projectId: number;
  propertyIds: number[];
}): Promise<ProjectKeywordQueryRecord[]> {
  if (args.propertyIds.length === 0) return [];

  const queryRows: AggregatedKeywordQueryRow[] =
    await keywordQueryRepo.aggregateQueryDatesByProperties(args.propertyIds);
  const queryPageRows: AggregatedKeywordQueryPageRow[] =
    await keywordQueryRepo.aggregateQueryPageDatesByProperties(
      args.propertyIds,
    );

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
    await keywordQueryRepo.upsertKeywordQueriesChunk(
      args.projectId,
      metadataChunk,
    );
  }

  return keywordQueryRepo.listByProjectId(args.projectId);
}

export async function refreshProjectKeywordQueriesForProject(
  projectId: number,
): Promise<ProjectKeywordQueryRecord[]> {
  const properties = await gscPropertyRepo.findAllByProjectId(projectId);

  return refreshProjectKeywordQueriesFromGsc({
    projectId,
    propertyIds: properties.map((property) => property.id),
  });
}

export async function getProjectKeywordQueriesByNormalizedQuery(args: {
  projectId: number;
}): Promise<Map<string, ProjectKeywordQueryRecord>> {
  const rows = await keywordQueryRepo.listByProjectId(args.projectId);
  return new Map(rows.map((row) => [row.normalizedQuery, row]));
}
