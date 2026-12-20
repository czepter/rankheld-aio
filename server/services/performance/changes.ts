import * as gscDailyPageRepo from "#server/repositories/gsc-daily-page.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as keywordQueryRepo from "#server/repositories/keyword-query.repo";
import * as pageRepo from "#server/repositories/page.repo";
import type { GscChangeSqlRow } from "#server/repositories/gsc-changes-sql";
import type { Actor } from "#server/services/context";
import { resolveBrandScope } from "#server/services/gsc/brand";
import { requireProjectAccess } from "#server/services/projects/access";
import { subtractDaysIso } from "#server/utils/date-window";
import { withDbRetry } from "#server/utils/db-retry";
import {
  getProjectPerformanceComparisonDateRange,
  type ProjectPerformanceRequestFilters,
} from "#server/utils/project-performance-filters";
import type {
  GscChangeRow,
  GscChangesResponse,
} from "~~/shared/types/gsc-brand";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";

/**
 * The same bound the other Search Console insight scans use: an unbounded
 * historical scan is what produced the TimescaleDB out-of-memory failures.
 */
export const MAX_CHANGES_WINDOW_DAYS = 90;
export const CHANGES_PER_SIDE = 5;

export type ChangesDimension = "query" | "page";

const daysInclusive = (startDate: string, endDate: string) =>
  Math.round(
    (new Date(`${endDate}T00:00:00Z`).getTime() -
      new Date(`${startDate}T00:00:00Z`).getTime()) /
      86_400_000,
  ) + 1;

/**
 * The two windows the changes compare: the selected range (shortened to its
 * last 90 days when longer) and its comparison range.
 */
export function changesWindows(filters: ProjectPerformanceRequestFilters) {
  const windowShortened =
    daysInclusive(filters.startDate, filters.endDate) > MAX_CHANGES_WINDOW_DAYS;
  const window = {
    startDate: windowShortened
      ? subtractDaysIso(filters.endDate, MAX_CHANGES_WINDOW_DAYS - 1)
      : filters.startDate,
    endDate: filters.endDate,
  };
  const comparisonWindow = getProjectPerformanceComparisonDateRange({
    compare: filters.compare,
    startDate: window.startDate,
    endDate: window.endDate,
  });
  return { window, comparisonWindow, windowShortened };
}

export function toRow(row: GscChangeSqlRow, id: string | null): GscChangeRow {
  return {
    key: row.item,
    clicksNow: row.clicksNow,
    clicksBefore: row.clicksBefore,
    difference: row.clicksNow - row.clicksBefore,
    impressionsNow: row.impressionsNow,
    impressionsBefore: row.impressionsBefore,
    positionNow: row.positionNow,
    positionBefore: row.positionBefore,
    state: row.state,
    id,
  };
}

/**
 * The five queries or pages that gained and the five that lost the most clicks
 * between the selected range and its comparison range (`compare`), from the
 * stored levels. A row in one window only counts with 0 on the other side and
 * is marked `new` or `dropped`. Ties go to the larger impressions difference,
 * then to the text. A range longer than 90 days is shortened to its last 90
 * days and the response says so.
 *
 * Queries respect the brand filter; pages have no query and ignore it.
 */
export async function getProjectChanges(
  actor: Actor,
  projectCuid: string,
  dimension: ChangesDimension,
  filters: ProjectPerformanceRequestFilters,
): Promise<GscChangesResponse> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );

  const { window, comparisonWindow, windowShortened } = changesWindows(filters);
  const base = { dimension, window, comparisonWindow, windowShortened };

  const properties = await gscPropertyRepo.findByProjectIds([project.id]);
  const propertyIds = properties.map((property) => property.id);
  if (propertyIds.length === 0) return { ...base, gained: [], lost: [] };

  const rows =
    dimension === "query"
      ? await withDbRetry(async () =>
          gscDailyQueryRepo.biggestQueryChanges(
            propertyIds,
            window,
            comparisonWindow,
            filters.country,
            CHANGES_PER_SIDE,
            await resolveBrandScope(project.id, filters.brand),
          ),
        )
      : await withDbRetry(() =>
          gscDailyPageRepo.biggestPageChanges(
            propertyIds,
            window,
            comparisonWindow,
            filters.country,
            CHANGES_PER_SIDE,
          ),
        );

  const ids = new Map<string, string>();
  if (rows.length > 0 && dimension === "query") {
    const byNormalized = await keywordQueryRepo.cuidsByNormalizedQueries(
      project.id,
      [...new Set(rows.map((row) => normalizeProjectKeywordQuery(row.item)))],
    );
    for (const row of rows) {
      const cuid = byNormalized.get(normalizeProjectKeywordQuery(row.item));
      if (cuid) ids.set(row.item, cuid);
    }
  } else if (rows.length > 0) {
    const pageRows = await pageRepo.findByProjectAndIdentifiers(
      project.id,
      rows.map((row) => row.pageId).filter((id): id is number => id !== null),
      rows.map((row) => row.item),
    );
    const byId = new Map(pageRows.map((page) => [page.id, page.cuid]));
    const byUrl = new Map(pageRows.map((page) => [page.url, page.cuid]));
    for (const row of rows) {
      const cuid =
        (row.pageId !== null ? byId.get(row.pageId) : undefined) ??
        byUrl.get(row.item);
      if (cuid) ids.set(row.item, cuid);
    }
  }

  const shape = (bucket: GscChangeSqlRow["bucket"]) =>
    rows
      .filter((row) => row.bucket === bucket)
      .map((row) => toRow(row, ids.get(row.item) ?? null));

  return { ...base, gained: shape("gained"), lost: shape("lost") };
}
