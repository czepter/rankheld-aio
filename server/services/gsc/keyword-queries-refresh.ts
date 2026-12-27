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
 * `buildProjectKeywordQueryMetadata` is kept exported (pure, no DB access).
 *
 * `refreshProjectKeywordQueriesFromGsc` aggregates only `(query, firstSeenDate,
 * lastSeenDate)` over the optional date range and upserts monotonically via
 * `keywordQueryRepo.upsertKeywordQueriesChunk` without computing unused
 * target-page rankings or reloading the full `keyword_queries` table.
 * `targetPageId` / `targetPageUrl` are user-owned via the keyword-target-pages
 * feature and are never written by this refresh path.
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

type AggregatedKeywordQueryRow = keywordQueryRepo.AggregatedKeywordQueryRow;

export type RefreshProjectKeywordQueriesOptions = {
  startDate?: string;
  endDate?: string;
  propertyIds?: number[];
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

function mergeAggregatedKeywordQueryDates(
  ...rowSets: ReadonlyArray<readonly AggregatedKeywordQueryRow[]>
): keywordQueryRepo.KeywordQueryUpsertRow[] {
  const buckets = new Map<string, keywordQueryRepo.KeywordQueryUpsertRow>();

  for (const rows of rowSets) {
    for (const row of rows) {
      const normalizedQuery = normalizeProjectKeywordQuery(row.query);
      if (!normalizedQuery) continue;

      const displayQuery = row.query.trim().replace(/\s+/g, " ");
      const existing = buckets.get(normalizedQuery);
      if (!existing) {
        buckets.set(normalizedQuery, {
          query: displayQuery,
          normalizedQuery,
          firstSeenDate: row.firstSeenDate,
          lastSeenDate: row.lastSeenDate,
        });
        continue;
      }

      if (row.firstSeenDate < existing.firstSeenDate) {
        existing.firstSeenDate = row.firstSeenDate;
        existing.query = displayQuery;
      }
      if (row.lastSeenDate > existing.lastSeenDate) {
        existing.lastSeenDate = row.lastSeenDate;
      }
    }
  }

  return Array.from(buckets.values()).sort((a, b) =>
    a.normalizedQuery.localeCompare(b.normalizedQuery),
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
  startDate?: string;
  endDate?: string;
}): Promise<{ upsertedCount: number }> {
  if (args.propertyIds.length === 0) return { upsertedCount: 0 };

  const range =
    args.startDate !== undefined || args.endDate !== undefined
      ? { startDate: args.startDate, endDate: args.endDate }
      : undefined;

  const [queryRows, queryPageRows] = await Promise.all([
    keywordQueryRepo.aggregateQueryDatesByProperties(args.propertyIds, range),
    keywordQueryRepo.aggregateQueryPageDatesByProperties(
      args.propertyIds,
      range,
    ),
  ]);

  const upsertRows = mergeAggregatedKeywordQueryDates(queryRows, queryPageRows);

  for (const metadataChunk of chunk(upsertRows, 500)) {
    await keywordQueryRepo.upsertKeywordQueriesChunk(
      args.projectId,
      metadataChunk,
    );
  }

  return { upsertedCount: upsertRows.length };
}

export async function refreshProjectKeywordQueriesForProject(
  projectId: number,
  options?: RefreshProjectKeywordQueriesOptions,
): Promise<{ upsertedCount: number }> {
  const propertyIds =
    options?.propertyIds ??
    (await gscPropertyRepo.findAllByProjectId(projectId)).map(
      (property) => property.id,
    );

  return refreshProjectKeywordQueriesFromGsc({
    projectId,
    propertyIds,
    startDate: options?.startDate,
    endDate: options?.endDate,
  });
}

export async function getProjectKeywordQueriesByNormalizedQuery(args: {
  projectId: number;
}): Promise<Map<string, ProjectKeywordQueryRecord>> {
  const rows = await keywordQueryRepo.listByProjectId(args.projectId);
  return new Map(rows.map((row) => [row.normalizedQuery, row]));
}
