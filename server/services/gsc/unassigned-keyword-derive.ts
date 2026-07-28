import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscDailyPageRepo from "#server/repositories/gsc-daily-page.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as keywordQueryRepo from "#server/repositories/keyword-query.repo";
import * as unassignedKeywordDailyRepo from "#server/repositories/unassigned-keyword-daily.repo";
import * as unassignedKeywordPageDailyRepo from "#server/repositories/unassigned-keyword-page-daily.repo";
import {
  buildUnassignedKeywordDailyRows,
  buildUnassignedKeywordPageDailyRows,
  type MaterializedUnassignedKeywordDailyRow,
  type MaterializedUnassignedKeywordPageDailyRow,
} from "#server/utils/project-unassigned-keyword";

/**
 * Service layer for server/workers/processors/unassigned-keyword-derive.ts
 * (sub-project 5, workers-onto-service-layer). Everything here is a verbatim
 * move of that processor's module-level helpers — only the DB calls were
 * rerouted through repositories; no query shape, ordering, or branch changed.
 */

export type UnassignedKeywordDeriveArgs = {
  projectId: number;
  projectGscPropertyId?: number;
  startDate?: string;
  endDate?: string;
};

export type UnassignedKeywordDeriveSkipped = {
  status: "skipped";
  reason: "no-properties";
  projectId: number;
  dailyRows: 0;
  pageRows: 0;
};

export type UnassignedKeywordDeriveSuccess = {
  status: "success";
  projectId: number;
  projectGscPropertyId: number | null;
  dailyRows: number;
  pageRows: number;
};

/**
 * How far back to look when a caller supplies no startDate.
 *
 * Both gsc_daily* tables are hypertables chunked on `date`, and an absent
 * lower bound left the planner nothing to exclude — it scanned every chunk
 * the project had ever accumulated. That is the shape behind this
 * database's 53200 out-of-memory failures, and this processor runs on a
 * schedule with no date arguments, so it was the common path rather than an
 * edge case.
 *
 * 90 days matches the bound already used elsewhere in this codebase for the
 * same reason. Callers that genuinely want a different window still pass
 * one; this only changes the previously-unbounded default.
 */
const DEFAULT_LOOKBACK_DAYS = 90;

function defaultStartDate(): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - DEFAULT_LOOKBACK_DAYS);
  return date.toISOString().slice(0, 10);
}

export async function deriveUnassignedKeywords(
  args: UnassignedKeywordDeriveArgs,
): Promise<UnassignedKeywordDeriveSkipped | UnassignedKeywordDeriveSuccess> {
  const { projectId, projectGscPropertyId, endDate } = args;
  // The processor's original `dateRangePredicates` applied this same
  // resolved-default `startDate` to EVERY query below, including the
  // deletes — there is no separate "unbounded delete" branch. `endDate`
  // alone stays genuinely optional (an omitted upper bound really is
  // unbounded, both here and in the original).
  const startDate = args.startDate ?? defaultStartDate();

  const propertyIds = await gscPropertyRepo.idsByProjectAndOptionalPropertyId(
    projectId,
    projectGscPropertyId,
  );

  if (propertyIds.length === 0) {
    return {
      status: "skipped",
      reason: "no-properties",
      projectId,
      dailyRows: 0,
      pageRows: 0,
    };
  }

  await unassignedKeywordDailyRepo.deleteInRange(
    projectId,
    propertyIds,
    startDate,
    endDate,
  );
  await unassignedKeywordPageDailyRepo.deleteInRange(
    projectId,
    propertyIds,
    startDate,
    endDate,
  );

  const [dailyRows, countryRows, pageRows] = await Promise.all([
    loadDailyRows({ projectId, propertyIds, startDate, endDate }),
    loadCountryRows({ projectId, propertyIds, startDate, endDate }),
    loadPageRows({ projectId, propertyIds, startDate, endDate }),
  ]);
  const allDailyRows = [...dailyRows, ...countryRows];

  await unassignedKeywordDailyRepo.upsertMany(allDailyRows);
  await unassignedKeywordPageDailyRepo.upsertMany(pageRows);

  await upsertKeywordIdentity({
    projectId,
    dates: [
      ...allDailyRows.map((row) => row.date),
      ...pageRows.map((row) => row.date),
    ],
  });

  return {
    status: "success",
    projectId,
    projectGscPropertyId: projectGscPropertyId ?? null,
    dailyRows: allDailyRows.length,
    pageRows: pageRows.length,
  };
}

async function loadDailyRows(args: {
  projectId: number;
  propertyIds: number[];
  startDate: string;
  endDate?: string;
}) {
  const totalRows = await gscDailyRepo.sumByPropertyAndDate(
    args.propertyIds,
    args.startDate,
    args.endDate,
  );
  const assignedRows = await gscDailyQueryRepo.sumAssignedByPropertyAndDate(
    args.propertyIds,
    args.startDate,
    args.endDate,
  );

  return buildUnassignedKeywordDailyRows({
    projectId: args.projectId,
    totalRows,
    assignedRows,
  });
}

async function loadCountryRows(args: {
  projectId: number;
  propertyIds: number[];
  startDate: string;
  endDate?: string;
}) {
  const totalRows = await gscDailyRepo.sumCountryByPropertyAndDate(
    args.propertyIds,
    args.startDate,
    args.endDate,
  );
  const assignedRows =
    await gscDailyQueryRepo.sumAssignedCountryByPropertyAndDate(
      args.propertyIds,
      args.startDate,
      args.endDate,
    );

  return buildUnassignedKeywordDailyRows({
    projectId: args.projectId,
    totalRows,
    assignedRows,
  });
}

async function loadPageRows(args: {
  projectId: number;
  propertyIds: number[];
  startDate: string;
  endDate?: string;
}) {
  const totalRows = await gscDailyPageRepo.sumPageByPropertyAndDate(
    args.propertyIds,
    args.startDate,
    args.endDate,
  );
  const assignedRows = await gscDailyPageRepo.sumQueryPageByPropertyAndDate(
    args.propertyIds,
    args.startDate,
    args.endDate,
  );

  return buildUnassignedKeywordPageDailyRows({
    projectId: args.projectId,
    totalRows,
    assignedRows,
  });
}

async function upsertKeywordIdentity(args: {
  projectId: number;
  dates: string[];
}) {
  if (args.dates.length === 0) return;

  const sortedDates = [...args.dates].sort((a, b) => a.localeCompare(b));
  const firstSeenDate = sortedDates[0]!;
  const lastSeenDate = sortedDates.at(-1)!;

  await keywordQueryRepo.upsertUnassignedIdentity(
    args.projectId,
    firstSeenDate,
    lastSeenDate,
  );
}

export type {
  MaterializedUnassignedKeywordDailyRow,
  MaterializedUnassignedKeywordPageDailyRow,
};
