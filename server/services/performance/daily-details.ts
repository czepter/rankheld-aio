import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as unassignedKeywordDailyRepo from "#server/repositories/unassigned-keyword-daily.repo";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  aggregateProjectDailyPerformanceDetails,
  type ProjectDailyPerformanceDriverInputRow,
  type ProjectDailyPerformanceMetricRow,
  type ProjectDailyPerformanceUnassignedInputRow,
} from "#server/utils/project-daily-performance-details";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { UNASSIGNED_KEYWORD_COUNTRY_ALL } from "~~/shared/utils/project-unassigned-keyword";

function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

function addIsoDays(value: string, days: number) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * Domain-level daily performance drilldown (day-vs-7-day-baseline deltas,
 * plus the top drivers behind them), ready for an adapter to serialize.
 * Moved from server/api/projects/[cuid]/performance/daily-details.get.ts
 * with database calls routed through repositories; the aggregation logic
 * itself is unchanged.
 *
 * Throws `ServiceError(400)` when `selectedDate` is missing/invalid, and
 * `ServiceError(404)` (via `requireProjectAccess`) when the project does not
 * exist or is not owned by this user.
 */
export async function getProjectDailyDetails(
  userId: string,
  projectCuid: string,
  filters: ProjectPerformanceRequestFilters,
  selectedDate: unknown,
) {
  if (!isIsoDate(selectedDate)) {
    throw new ServiceError(400, "A valid date query parameter is required.");
  }

  const baselineStartDate = addIsoDays(selectedDate, -7);
  const baselineEndDate = addIsoDays(selectedDate, -1);

  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );

  const propertyRows = await gscPropertyRepo.findByProjectIds([project.id]);
  const propertyIds = propertyRows.map((row) => row.id);

  if (propertyIds.length === 0) {
    return aggregateProjectDailyPerformanceDetails({
      baselineDailyRows: [],
      baselineDriverRows: [],
      baselineUnassignedRows: [],
      dailyRows: [],
      date: selectedDate,
      driverRows: [],
      unassignedRows: [],
    });
  }

  const dailyRows = (await gscDailyRepo.dailyMetricsByDateRange(
    propertyIds,
    selectedDate,
    selectedDate,
    filters.country,
  )) as ProjectDailyPerformanceMetricRow[];

  const baselineDailyRows = (await gscDailyRepo.dailyMetricsByDateRange(
    propertyIds,
    baselineStartDate,
    baselineEndDate,
    filters.country,
  )) as ProjectDailyPerformanceMetricRow[];

  const driverRows = (await gscDailyQueryRepo.driverRowsForDate(
    propertyIds,
    selectedDate,
    filters.country,
  )) as ProjectDailyPerformanceDriverInputRow[];

  const baselineDriverRows = (await gscDailyQueryRepo.driverRowsByDateRange(
    propertyIds,
    baselineStartDate,
    baselineEndDate,
    filters.country,
  )) as ProjectDailyPerformanceDriverInputRow[];

  const unassignedCountry =
    filters.country === "all"
      ? UNASSIGNED_KEYWORD_COUNTRY_ALL
      : filters.country;
  // No casts: the repository's row type is concrete since spec 6.3 finding 4.
  const unassignedRows: ProjectDailyPerformanceUnassignedInputRow[] =
    await unassignedKeywordDailyRepo.dailyMetricsTrendByDateRange(
      propertyIds,
      selectedDate,
      selectedDate,
      unassignedCountry,
    );
  const baselineUnassignedRows: ProjectDailyPerformanceUnassignedInputRow[] =
    await unassignedKeywordDailyRepo.dailyMetricsTrendByDateRange(
      propertyIds,
      baselineStartDate,
      baselineEndDate,
      unassignedCountry,
    );

  return aggregateProjectDailyPerformanceDetails({
    baselineDailyRows,
    baselineDriverRows,
    baselineUnassignedRows,
    dailyRows,
    date: selectedDate,
    driverRows,
    unassignedRows,
  });
}
