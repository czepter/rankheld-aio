import * as gscDailyPageRepo from "#server/repositories/gsc-daily-page.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as keywordQueryRepo from "#server/repositories/keyword-query.repo";
import * as pageRepo from "#server/repositories/page.repo";
import type { Actor } from "#server/services/context";
import {
  CHANGES_PER_SIDE,
  changesWindows,
  getProjectChanges,
  toRow,
  type ChangesDimension,
} from "#server/services/performance/changes";
import { resolveBrandScope } from "#server/services/gsc/brand";
import {
  loadBingWindow,
  normalizePageKey,
  normalizeQueryKey,
  pageLookupVariants,
  type BingWindow,
} from "#server/services/performance/search-performance-bing";
import {
  bingSiteIdFor,
  inBrandScope,
} from "#server/services/performance/search-performance-blocks";
import {
  addTo,
  rankChanges,
  statOf,
  statOfBing,
  type ChangeIdentity,
  type StatMap,
} from "#server/services/performance/search-performance-blocks-math";
import { requireProjectAccess } from "#server/services/projects/access";
import { withDbRetry } from "#server/utils/db-retry";
import { pageIdentityKey } from "#server/utils/project-pages";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type { GscChangesResponse } from "~~/shared/types/gsc-brand";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import type { SearchPerformanceSource } from "~~/shared/utils/search-performance-sources";
import type { GscChangeSqlRow } from "#server/repositories/gsc-changes-sql";

type Windows = ReturnType<typeof changesWindows>;

function bingStats(
  window: BingWindow,
  dimension: ChangesDimension,
  scope: Parameters<typeof inBrandScope>[1],
): StatMap {
  const source = dimension === "query" ? window.queries : window.pages;
  const kept = dimension === "query" ? inBrandScope(source, scope) : source;
  const stats: StatMap = new Map();
  for (const [key, stat] of kept) stats.set(key, statOfBing(stat));
  return stats;
}

/**
 * Google's rows for the Bing keys, plus Google's own biggest movers, as one
 * stat map per window. The keys Bing knows come from their own lookup, so a
 * key never counts twice.
 */
async function googleStats(args: {
  propertyIds: number[];
  dimension: ChangesDimension;
  windows: Windows;
  country: string;
  bingKeys: ReadonlySet<string>;
  bingRaw: ReadonlySet<string>;
  scope: Parameters<typeof inBrandScope>[1];
  limit: number;
}) {
  const { windows, propertyIds, dimension, country } = args;
  const normalize =
    dimension === "query" ? normalizeQueryKey : normalizePageKey;
  const now: StatMap = new Map();
  const before: StatMap = new Map();
  const identities = new Map<string, ChangeIdentity>();

  const keep = (item: string, pageId: number | null, into: StatMap | null) => {
    const key = normalize(item);
    if (!key) return null;
    if (!identities.has(key)) identities.set(key, { item, pageId });
    return into ? key : null;
  };

  const lookup = async (window: Windows["window"], into: StatMap) => {
    const rows =
      dimension === "query"
        ? await gscDailyQueryRepo.queryChangeStatsForKeys(
            propertyIds,
            window,
            country,
            [...args.bingKeys],
          )
        : await gscDailyPageRepo.pageChangeStatsForUrls(
            propertyIds,
            window,
            country,
            [...args.bingRaw],
          );
    for (const row of rows) {
      const key = keep(row.item, row.pageId, into);
      if (key) addTo(into, key, statOf(row));
    }
  };

  const top: GscChangeSqlRow[] = await withDbRetry(async () =>
    dimension === "query"
      ? gscDailyQueryRepo.biggestQueryChanges(
          propertyIds,
          windows.window,
          windows.comparisonWindow,
          country,
          args.limit,
          args.scope,
        )
      : gscDailyPageRepo.biggestPageChanges(
          propertyIds,
          windows.window,
          windows.comparisonWindow,
          country,
          args.limit,
        ),
  );

  await Promise.all([
    lookup(windows.window, now),
    lookup(windows.comparisonWindow, before),
  ]);
  for (const row of top) {
    const key = normalize(row.item);
    if (!key || args.bingKeys.has(key)) continue;
    if (!identities.has(key)) {
      identities.set(key, { item: row.item, pageId: row.pageId });
    }
    if (row.state !== "dropped") {
      addTo(
        now,
        key,
        statOf({
          clicks: row.clicksNow,
          impressions: row.impressionsNow,
          position: row.positionNow,
        }),
      );
    }
    if (row.state !== "new") {
      addTo(
        before,
        key,
        statOf({
          clicks: row.clicksBefore,
          impressions: row.impressionsBefore,
          position: row.positionBefore,
        }),
      );
    }
  }
  return { now, before, identities };
}

function mergeStatMaps(a: StatMap, b: StatMap): StatMap {
  const merged: StatMap = new Map(a);
  for (const [key, stat] of b) addTo(merged, key, stat);
  return merged;
}

/**
 * The changes of one source. `google` is the Google answer untouched; `bing`
 * and `all` rank the same click differences between the same two windows with
 * the same limit and tie-breaks, over Bing's whole weeks of each window and,
 * for `all`, Google's days added key by key.
 */
export async function getSearchPerformanceChanges(
  actor: Actor,
  projectCuid: string,
  dimension: ChangesDimension,
  filters: ProjectPerformanceRequestFilters,
  source: SearchPerformanceSource,
): Promise<GscChangesResponse> {
  if (source === "google") {
    return getProjectChanges(actor, projectCuid, dimension, filters);
  }
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const siteId = await bingSiteIdFor(project.id, source, filters.country);
  if (siteId === null && source === "all") {
    return getProjectChanges(actor, projectCuid, dimension, filters);
  }

  const windows = changesWindows(filters);
  const base = {
    dimension,
    window: windows.window,
    comparisonWindow: windows.comparisonWindow,
    windowShortened: windows.windowShortened,
  };
  if (siteId === null) return { ...base, gained: [], lost: [] };

  const scope =
    dimension === "query"
      ? await resolveBrandScope(project.id, filters.brand)
      : undefined;
  const [bingNow, bingBefore] = await Promise.all([
    loadBingWindow(siteId, windows.window.startDate, windows.window.endDate),
    loadBingWindow(
      siteId,
      windows.comparisonWindow.startDate,
      windows.comparisonWindow.endDate,
    ),
  ]);
  let now = bingStats(bingNow, dimension, scope);
  let before = bingStats(bingBefore, dimension, scope);
  const identities = new Map<string, ChangeIdentity>();
  for (const key of new Set([...now.keys(), ...before.keys()])) {
    const raw =
      dimension === "page"
        ? (bingNow.pageUrls.get(key) ?? bingBefore.pageUrls.get(key) ?? key)
        : key;
    identities.set(key, { item: raw, pageId: null });
  }

  if (source === "all") {
    const properties = await gscPropertyRepo.findByProjectIds([project.id]);
    const propertyIds = properties.map((property) => property.id);
    if (propertyIds.length > 0) {
      const bingKeys = new Set([...now.keys(), ...before.keys()]);
      const raw = new Set<string>();
      for (const window of [bingNow, bingBefore]) {
        for (const key of window.pageUrls.keys()) {
          if (!bingKeys.has(key)) continue;
          for (const variant of pageLookupVariants(window.pageUrls.get(key)!)) {
            raw.add(variant);
          }
        }
      }
      const google = await googleStats({
        propertyIds,
        dimension,
        windows,
        country: filters.country,
        bingKeys,
        bingRaw: raw,
        scope,
        limit: CHANGES_PER_SIDE + bingKeys.size,
      });
      now = mergeStatMaps(google.now, now);
      before = mergeStatMaps(google.before, before);
      for (const [key, identity] of google.identities) {
        identities.set(key, identity);
      }
    }
  }

  const rows = rankChanges(now, before, identities, CHANGES_PER_SIDE);
  const ids = await resolveIds(project.id, dimension, rows);
  const shape = (bucket: GscChangeSqlRow["bucket"]) =>
    rows
      .filter((row) => row.bucket === bucket)
      .map((row) => toRow(row, ids.get(row.item) ?? null));
  return { ...base, gained: shape("gained"), lost: shape("lost") };
}

async function resolveIds(
  projectId: number,
  dimension: ChangesDimension,
  rows: readonly GscChangeSqlRow[],
): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  if (rows.length === 0) return ids;
  if (dimension === "query") {
    const byNormalized = await keywordQueryRepo.cuidsByNormalizedQueries(
      projectId,
      [...new Set(rows.map((row) => normalizeProjectKeywordQuery(row.item)))],
    );
    for (const row of rows) {
      const cuid = byNormalized.get(normalizeProjectKeywordQuery(row.item));
      if (cuid) ids.set(row.item, cuid);
    }
    return ids;
  }
  const pages = await pageRepo.listByProjectId(projectId);
  const byKey = new Map<string, string>();
  for (const page of pages) {
    const key = pageIdentityKey(page.url);
    if (key && !byKey.has(key)) byKey.set(key, page.cuid);
  }
  for (const row of rows) {
    const key = pageIdentityKey(row.item);
    const cuid = key ? byKey.get(key) : undefined;
    if (cuid) ids.set(row.item, cuid);
  }
  return ids;
}
