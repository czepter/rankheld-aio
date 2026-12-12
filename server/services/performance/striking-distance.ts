import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as keywordQueryRepo from "#server/repositories/keyword-query.repo";
import * as queryInsightsRepo from "#server/repositories/query-insights.repo";
import {
  lookupRange,
  pickBestPages,
  requestedRange,
  resolveWindow,
  shapeRows,
  type StrikingDistanceFilters,
} from "#server/services/performance/striking-distance-helpers";
import { resolveBrandScope } from "#server/services/gsc/brand";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { withDbRetry } from "#server/utils/db-retry";
import type { StrikingDistanceResponse } from "~~/shared/types/striking-distance";
import {
  STRIKING_DISTANCE_LIMIT,
  STRIKING_DISTANCE_MAX_POSITION,
  STRIKING_DISTANCE_MIN_IMPRESSIONS,
  STRIKING_DISTANCE_MIN_POSITION,
} from "~~/shared/utils/striking-distance";

const emptyResponse = (
  overrides: Partial<StrikingDistanceResponse>,
): StrikingDistanceResponse => ({
  rows: [],
  totalMatches: 0,
  hasProperty: false,
  window: null,
  comparisonWindow: null,
  windowClamped: false,
  dataThrough: null,
  lastSyncAt: null,
  ...overrides,
});

/**
 * Queries that rank just behind page one: impression-weighted position of the
 * whole window between 5 and 20, at least 10 impressions, the 100 with the
 * most impressions. Read-only on the archived Search Console tables; nothing
 * is fetched from Google.
 *
 * "Nicht zugeordnet" keywords are deliberately not part of it: that table has
 * neither a query text nor a position, so such a row can never satisfy the
 * band and there would be nothing to optimise.
 *
 * Without a date range from the caller the window is the last 28 days, not the
 * 3 months of the shared performance filter; it is anchored on the newest day
 * that has data, because Google's reporting lag varies.
 */
export async function getProjectStrikingDistance(
  userId: string,
  projectCuid: string,
  filters: StrikingDistanceFilters,
  today: Date = new Date(),
): Promise<StrikingDistanceResponse> {
  const project = await requireOwnedProject(userId, projectCuid);

  const propertyRows = await gscPropertyRepo.findByProjectIds([project.id]);
  const propertyIds = propertyRows.map((property) => property.id);

  if (propertyIds.length === 0) return emptyResponse({ hasProperty: false });

  const syncedAt = propertyRows
    .map((property) => property.lastSyncAt)
    .filter((value): value is Date => value instanceof Date)
    .sort((left, right) => right.getTime() - left.getTime())[0];
  const lastSyncAt = syncedAt ? syncedAt.toISOString() : null;

  const lookup = lookupRange(requestedRange(filters, today));
  const dataThrough = await withDbRetry(() =>
    gscDailyRepo.latestDateInRange(
      propertyIds,
      lookup.startDate,
      lookup.endDate,
    ),
  );
  const resolved = resolveWindow(filters, dataThrough, today);

  if (!resolved) return emptyResponse({ hasProperty: true, lastSyncAt });

  const { window, comparisonWindow, windowClamped } = resolved;

  const brandScope = await resolveBrandScope(project.id, filters.brand);

  const matches = await withDbRetry(() =>
    queryInsightsRepo.strikingDistanceQueries(
      propertyIds,
      window.startDate,
      window.endDate,
      filters.country,
      {
        minPosition: STRIKING_DISTANCE_MIN_POSITION,
        maxPosition: STRIKING_DISTANCE_MAX_POSITION,
        minImpressions: STRIKING_DISTANCE_MIN_IMPRESSIONS,
        limit: STRIKING_DISTANCE_LIMIT,
      },
      brandScope,
    ),
  );

  const base = {
    hasProperty: true,
    window,
    comparisonWindow,
    windowClamped,
    dataThrough,
    lastSyncAt,
  };

  if (matches.length === 0) return emptyResponse(base);

  const queryTexts = matches.map((row) => row.query);

  // The follow-up lookups are bounded to the (at most 100) matched texts, so
  // they stay cheap however many queries the property has.
  const [previousRows, pageRows] = await withDbRetry(() =>
    Promise.all([
      queryInsightsRepo.weightedPositionsForQueries(
        propertyIds,
        comparisonWindow.startDate,
        comparisonWindow.endDate,
        filters.country,
        queryTexts,
      ),
      gscDailyQueryRepo.aggregatedQueryPagesByQueries(
        propertyIds,
        window.startDate,
        window.endDate,
        queryTexts,
      ),
    ]),
  );

  const keywordQueryRows = await keywordQueryRepo.listByProjectId(project.id);

  return {
    ...base,
    rows: shapeRows({
      current: matches,
      previousPositions: new Map(
        previousRows.map((row) => [row.query, Number(row.position)]),
      ),
      bestPages: pickBestPages(pageRows),
      idByNormalizedQuery: new Map(
        keywordQueryRows.map((row) => [row.normalizedQuery, row.cuid]),
      ),
    }),
    totalMatches: Number(matches[0]?.totalMatches ?? matches.length),
  };
}
