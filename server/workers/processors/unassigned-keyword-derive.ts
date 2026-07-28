import { db } from "#server/db";
import {
  gscDaily,
  gscDailyCountry,
  gscDailyPage,
  gscDailyQuery,
  gscDailyQueryCountry,
  gscDailyQueryPage,
  keywordQueries,
  projectGscProperties,
  unassignedKeywordDaily,
  unassignedKeywordPageDaily,
} from "#server/db/schema.postgres";
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import {
  buildUnassignedKeywordDailyRows,
  buildUnassignedKeywordPageDailyRows,
  type MaterializedUnassignedKeywordDailyRow,
  type MaterializedUnassignedKeywordPageDailyRow,
} from "#server/utils/project-unassigned-keyword";
import {
  UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
  UNASSIGNED_KEYWORD_QUERY,
} from "~~/shared/utils/project-unassigned-keyword";
import { queues } from "../queues";

const INSERT_CHUNK_SIZE = 5_000;

type UnassignedKeywordDeriveJob = {
  data: {
    projectId: number;
    projectGscPropertyId?: number;
    startDate?: string;
    endDate?: string;
    triggeredBy?: string;
  };
};

type PropertyRow = {
  id: number;
};

function chunk<T>(values: T[], size: number) {
  const chunks: T[][] = [];

  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size));
  }

  return chunks;
}

/**
 * How far back to look when a caller supplies no startDate.
 *
 * Both gsc_daily* tables are hypertables chunked on `date`, and an absent
 * lower bound left the planner nothing to exclude — it scanned every chunk the
 * project had ever accumulated. That is the shape behind this database's 53200
 * out-of-memory failures, and this processor runs on a schedule with no date
 * arguments, so it was the common path rather than an edge case.
 *
 * 90 days matches the bound already used elsewhere in this codebase for the
 * same reason. Callers that genuinely want a different window still pass one;
 * this only changes the previously-unbounded default.
 */
const DEFAULT_LOOKBACK_DAYS = 90;

function defaultStartDate(): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - DEFAULT_LOOKBACK_DAYS);
  return date.toISOString().slice(0, 10);
}

function dateRangePredicates<TColumn>(column: TColumn, args: {
  startDate?: string;
  endDate?: string;
}) {
  const predicates = [];

  predicates.push(gte(column as never, args.startDate ?? defaultStartDate()));
  if (args.endDate) predicates.push(lte(column as never, args.endDate));

  return predicates;
}

function projectDateRange<TTable extends { projectId: unknown; date: unknown }>(
  table: TTable,
  args: {
    projectId: number;
    propertyIds: number[];
    propertyColumn: unknown;
    startDate?: string;
    endDate?: string;
  },
) {
  return and(
    eq(table.projectId as never, args.projectId),
    inArray(args.propertyColumn as never, args.propertyIds),
    ...dateRangePredicates(table.date, args),
  );
}

async function loadPropertyIds(args: {
  projectId: number;
  projectGscPropertyId?: number;
}) {
  const predicates = [eq(projectGscProperties.projectId, args.projectId)];

  if (typeof args.projectGscPropertyId === "number") {
    predicates.push(eq(projectGscProperties.id, args.projectGscPropertyId));
  }

  const propertyRows = (await db
    .select({ id: projectGscProperties.id })
    .from(projectGscProperties)
    .where(and(...predicates))
    .execute()) as PropertyRow[];

  return propertyRows.map((row) => row.id);
}

async function deleteExistingRows(args: {
  projectId: number;
  propertyIds: number[];
  startDate?: string;
  endDate?: string;
}) {
  await db
    .delete(unassignedKeywordDaily)
    .where(
      projectDateRange(unassignedKeywordDaily, {
        projectId: args.projectId,
        propertyIds: args.propertyIds,
        propertyColumn: unassignedKeywordDaily.projectGscPropertyId,
        startDate: args.startDate,
        endDate: args.endDate,
      }),
    )
    .execute();

  await db
    .delete(unassignedKeywordPageDaily)
    .where(
      projectDateRange(unassignedKeywordPageDaily, {
        projectId: args.projectId,
        propertyIds: args.propertyIds,
        propertyColumn: unassignedKeywordPageDaily.projectGscPropertyId,
        startDate: args.startDate,
        endDate: args.endDate,
      }),
    )
    .execute();
}

async function loadDailyRows(args: {
  projectId: number;
  propertyIds: number[];
  startDate?: string;
  endDate?: string;
}) {
  const totalRows = await db
    .select({
      projectGscPropertyId: gscDaily.projectGscPropertyId,
      date: gscDaily.date,
      clicks: sql<number>`SUM(${gscDaily.clicks})`,
      impressions: sql<number>`SUM(${gscDaily.impressions})`,
    })
    .from(gscDaily)
    .where(
      and(
        inArray(gscDaily.projectGscPropertyId, args.propertyIds),
        ...dateRangePredicates(gscDaily.date, args),
      ),
    )
    .groupBy(gscDaily.projectGscPropertyId, gscDaily.date)
    .execute();

  const assignedRows = await db
    .select({
      projectGscPropertyId: gscDailyQuery.projectGscPropertyId,
      date: gscDailyQuery.date,
      clicks: sql<number>`SUM(${gscDailyQuery.clicks})`,
      impressions: sql<number>`SUM(${gscDailyQuery.impressions})`,
    })
    .from(gscDailyQuery)
    .where(
      and(
        inArray(gscDailyQuery.projectGscPropertyId, args.propertyIds),
        ...dateRangePredicates(gscDailyQuery.date, args),
      ),
    )
    .groupBy(gscDailyQuery.projectGscPropertyId, gscDailyQuery.date)
    .execute();

  return buildUnassignedKeywordDailyRows({
    projectId: args.projectId,
    totalRows,
    assignedRows,
  });
}

async function loadCountryRows(args: {
  projectId: number;
  propertyIds: number[];
  startDate?: string;
  endDate?: string;
}) {
  const totalRows = await db
    .select({
      projectGscPropertyId: gscDailyCountry.projectGscPropertyId,
      date: gscDailyCountry.date,
      country: gscDailyCountry.country,
      clicks: sql<number>`SUM(${gscDailyCountry.clicks})`,
      impressions: sql<number>`SUM(${gscDailyCountry.impressions})`,
    })
    .from(gscDailyCountry)
    .where(
      and(
        inArray(gscDailyCountry.projectGscPropertyId, args.propertyIds),
        ...dateRangePredicates(gscDailyCountry.date, args),
      ),
    )
    .groupBy(
      gscDailyCountry.projectGscPropertyId,
      gscDailyCountry.date,
      gscDailyCountry.country,
    )
    .execute();

  const assignedRows = await db
    .select({
      projectGscPropertyId: gscDailyQueryCountry.projectGscPropertyId,
      date: gscDailyQueryCountry.date,
      country: gscDailyQueryCountry.country,
      clicks: sql<number>`SUM(${gscDailyQueryCountry.clicks})`,
      impressions: sql<number>`SUM(${gscDailyQueryCountry.impressions})`,
    })
    .from(gscDailyQueryCountry)
    .where(
      and(
        inArray(gscDailyQueryCountry.projectGscPropertyId, args.propertyIds),
        ...dateRangePredicates(gscDailyQueryCountry.date, args),
      ),
    )
    .groupBy(
      gscDailyQueryCountry.projectGscPropertyId,
      gscDailyQueryCountry.date,
      gscDailyQueryCountry.country,
    )
    .execute();

  return buildUnassignedKeywordDailyRows({
    projectId: args.projectId,
    totalRows,
    assignedRows,
  });
}

async function loadPageRows(args: {
  projectId: number;
  propertyIds: number[];
  startDate?: string;
  endDate?: string;
}) {
  const totalRows = await db
    .select({
      projectGscPropertyId: gscDailyPage.projectGscPropertyId,
      date: gscDailyPage.date,
      pageId: sql<number | null>`MAX(${gscDailyPage.pageId})`,
      pageUrl: gscDailyPage.pageUrl,
      clicks: sql<number>`SUM(${gscDailyPage.clicks})`,
      impressions: sql<number>`SUM(${gscDailyPage.impressions})`,
    })
    .from(gscDailyPage)
    .where(
      and(
        inArray(gscDailyPage.projectGscPropertyId, args.propertyIds),
        ...dateRangePredicates(gscDailyPage.date, args),
      ),
    )
    .groupBy(
      gscDailyPage.projectGscPropertyId,
      gscDailyPage.date,
      gscDailyPage.pageUrl,
    )
    .execute();

  const assignedRows = await db
    .select({
      projectGscPropertyId: gscDailyQueryPage.projectGscPropertyId,
      date: gscDailyQueryPage.date,
      pageId: sql<number | null>`MAX(${gscDailyQueryPage.pageId})`,
      pageUrl: gscDailyQueryPage.pageUrl,
      clicks: sql<number>`SUM(${gscDailyQueryPage.clicks})`,
      impressions: sql<number>`SUM(${gscDailyQueryPage.impressions})`,
    })
    .from(gscDailyQueryPage)
    .where(
      and(
        inArray(gscDailyQueryPage.projectGscPropertyId, args.propertyIds),
        ...dateRangePredicates(gscDailyQueryPage.date, args),
      ),
    )
    .groupBy(
      gscDailyQueryPage.projectGscPropertyId,
      gscDailyQueryPage.date,
      gscDailyQueryPage.pageUrl,
    )
    .execute();

  return buildUnassignedKeywordPageDailyRows({
    projectId: args.projectId,
    totalRows,
    assignedRows,
  });
}

async function insertDailyRows(rows: MaterializedUnassignedKeywordDailyRow[]) {
  for (const rowChunk of chunk(rows, INSERT_CHUNK_SIZE)) {
    await db
      .insert(unassignedKeywordDaily)
      .values(rowChunk)
      .onConflictDoUpdate({
        target: [
          unassignedKeywordDaily.projectGscPropertyId,
          unassignedKeywordDaily.date,
          unassignedKeywordDaily.country,
        ],
        set: {
          projectId: sql.raw(`EXCLUDED.project_id`),
          clicks: sql.raw(`EXCLUDED.clicks`),
          impressions: sql.raw(`EXCLUDED.impressions`),
          ctr: sql.raw(`EXCLUDED.ctr`),
          position: sql.raw(`EXCLUDED.position`),
          calculatedAt: sql`now()`,
        },
      })
      .execute();
  }
}

async function insertPageRows(
  rows: MaterializedUnassignedKeywordPageDailyRow[],
) {
  for (const rowChunk of chunk(rows, INSERT_CHUNK_SIZE)) {
    await db
      .insert(unassignedKeywordPageDaily)
      .values(rowChunk)
      .onConflictDoUpdate({
        target: [
          unassignedKeywordPageDaily.projectGscPropertyId,
          unassignedKeywordPageDaily.date,
          unassignedKeywordPageDaily.pageUrl,
        ],
        set: {
          projectId: sql.raw(`EXCLUDED.project_id`),
          pageId: sql.raw(`EXCLUDED.page_id`),
          clicks: sql.raw(`EXCLUDED.clicks`),
          impressions: sql.raw(`EXCLUDED.impressions`),
          ctr: sql.raw(`EXCLUDED.ctr`),
          position: sql.raw(`EXCLUDED.position`),
          calculatedAt: sql`now()`,
        },
      })
      .execute();
  }
}

async function upsertKeywordIdentity(args: {
  projectId: number;
  dates: string[];
}) {
  if (args.dates.length === 0) return;

  const sortedDates = [...args.dates].sort((a, b) => a.localeCompare(b));
  const firstSeenDate = sortedDates[0]!;
  const lastSeenDate = sortedDates.at(-1)!;

  await db
    .insert(keywordQueries)
    .values({
      projectId: args.projectId,
      query: UNASSIGNED_KEYWORD_QUERY,
      normalizedQuery: UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
      firstSeenDate,
      lastSeenDate,
      targetPageId: null,
      targetPageUrl: null,
    })
    .onConflictDoUpdate({
      target: [keywordQueries.projectId, keywordQueries.normalizedQuery] as never,
      set: {
        query: sql.raw(`EXCLUDED.query`),
        firstSeenDate: sql`
          LEAST(
            COALESCE(${keywordQueries.firstSeenDate}, EXCLUDED.first_seen_date),
            EXCLUDED.first_seen_date
          )
        `,
        lastSeenDate: sql`
          GREATEST(
            COALESCE(${keywordQueries.lastSeenDate}, EXCLUDED.last_seen_date),
            EXCLUDED.last_seen_date
          )
        `,
        targetPageId: null,
        targetPageUrl: null,
        updatedAt: sql`now()`,
      },
    })
    .execute();
}

export async function processUnassignedKeywordDerive(
  job: UnassignedKeywordDeriveJob,
) {
  const { projectId, projectGscPropertyId, startDate, endDate } = job.data;
  const propertyIds = await loadPropertyIds({ projectId, projectGscPropertyId });

  if (propertyIds.length === 0) {
    return {
      status: "skipped",
      reason: "no-properties",
      projectId,
      dailyRows: 0,
      pageRows: 0,
    };
  }

  await deleteExistingRows({ projectId, propertyIds, startDate, endDate });

  const [dailyRows, countryRows, pageRows] = await Promise.all([
    loadDailyRows({ projectId, propertyIds, startDate, endDate }),
    loadCountryRows({ projectId, propertyIds, startDate, endDate }),
    loadPageRows({ projectId, propertyIds, startDate, endDate }),
  ]);
  const allDailyRows = [...dailyRows, ...countryRows];

  await insertDailyRows(allDailyRows);
  await insertPageRows(pageRows);

  await upsertKeywordIdentity({
    projectId,
    dates: [
      ...allDailyRows.map((row) => row.date),
      ...pageRows.map((row) => row.date),
    ],
  });

  await queues.t2Derive.add(
    `t2-derive-unassigned-${projectId}-${Date.now()}`,
    {
      projectId,
      triggeredBy: "unassigned-keyword-derive",
    },
    {
      attempts: 3,
      backoff: { type: "exponential", delay: 2000 },
      removeOnComplete: true,
    },
  );

  return {
    status: "success",
    projectId,
    projectGscPropertyId: projectGscPropertyId ?? null,
    dailyRows: allDailyRows.length,
    pageRows: pageRows.length,
  };
}
