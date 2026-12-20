import * as bingQueryWeeklyRepo from "#server/repositories/bing-query-weekly.repo";
import * as bingTrafficDailyRepo from "#server/repositories/bing-traffic-daily.repo";
import * as gscBrandDailyRepo from "#server/repositories/gsc-brand-daily.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import { addDays } from "#server/services/bing/aggregate";
import type { Actor } from "#server/services/context";
import { enqueueBrandRollup } from "#server/services/gsc/brand-rollup-enqueue";
import { getBrandSplit, loadBrandSpec } from "#server/services/gsc/brand";
import { loadBingWeeks } from "#server/services/performance/search-performance-bing";
import { bingSiteIdFor } from "#server/services/performance/search-performance-blocks";
import {
  addBingWeekRow,
  addGoogleDay,
  emptySegmentSums,
  toSegment,
  type SegmentSums,
} from "#server/services/performance/search-performance-blocks-math";
import { requireProjectAccess } from "#server/services/projects/access";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type {
  BrandSplitPoint,
  BrandSplitResponse,
} from "~~/shared/types/gsc-brand";
import { classifyBrand } from "~~/shared/utils/brand-match";
import type { SearchPerformanceSource } from "~~/shared/utils/search-performance-sources";

type SplitFilters = Pick<
  ProjectPerformanceRequestFilters,
  "country" | "startDate" | "endDate"
>;

const noTotals = (propertyClicks: number) => ({
  brandClicks: 0,
  nonBrandClicks: 0,
  propertyClicks,
});

/**
 * Brand against non-brand clicks of one source. `google` is the daily Google
 * answer untouched. Bing sends its queries per week, so `bing` and `all`
 * answer one point per whole Bing week of the period: Bing's query rows are
 * classified with the project's brand rules, and for `all` the Google days of
 * the same weeks are added from the rollup.
 */
export async function getSearchPerformanceBrandSplit(
  actor: Actor,
  projectCuid: string,
  filters: SplitFilters,
  source: SearchPerformanceSource,
): Promise<BrandSplitResponse> {
  if (source === "google") return getBrandSplit(actor, projectCuid, filters);

  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const siteId = await bingSiteIdFor(project.id, source, filters.country);
  if (siteId === null && source === "all") {
    return getBrandSplit(actor, projectCuid, filters);
  }
  const base = {
    granularity: "week" as const,
    series: [] as BrandSplitPoint[],
    unsplit: [] as BrandSplitResponse["unsplit"],
    hiddenQueriesNote: false,
  };
  if (siteId === null) {
    return { ...base, status: "not_connected", totals: noTotals(0) };
  }

  const weeks = await loadBingWeeks(siteId, filters.startDate, filters.endDate);
  const anchors = weeks.anchors;
  if (anchors.length === 0) {
    if (source === "all") return getBrandSplit(actor, projectCuid, filters);
    return { ...base, status: "no_data", totals: noTotals(0) };
  }
  const first = anchors[0]!;
  const last = addDays(anchors[anchors.length - 1]!, 6);
  const anchorOf = (date: string) =>
    anchors.find((anchor) => date >= anchor && date <= addDays(anchor, 6));

  /* Bing alone is bucketed by its own weeks. Beide must not let Bing's lag
     decide which Google days count, so it tiles the whole period into seven
     day buckets and drops each Bing week into the bucket of its anchor. */
  const buckets: string[] = [];
  if (source === "all") {
    for (
      let day = filters.startDate;
      day <= filters.endDate;
      day = addDays(day, 7)
    ) {
      buckets.push(day);
    }
  } else {
    buckets.push(...anchors);
  }
  const gridOf = (date: string) => {
    let found: string | undefined;
    for (const bucket of buckets) {
      if (bucket > date) break;
      found = bucket;
    }
    return found;
  };
  const bucketOfBing = (date: string) => {
    const anchor = anchorOf(date);
    return anchor === undefined || source !== "all" ? anchor : gridOf(anchor);
  };
  const bucketOfGoogle = (date: string) =>
    date < filters.startDate || date > filters.endDate
      ? undefined
      : gridOf(date);

  const traffic = await bingTrafficDailyRepo.range(siteId, first, last);
  const weekTraffic = new Map<string, { clicks: number; impressions: number }>(
    buckets.map((bucket) => [bucket, { clicks: 0, impressions: 0 }]),
  );
  for (const row of traffic) {
    const anchor = bucketOfBing(row.date);
    if (!anchor) continue;
    const sum = weekTraffic.get(anchor)!;
    sum.clicks += row.clicks;
    sum.impressions += row.impressions;
  }

  const properties =
    source === "all"
      ? await gscPropertyRepo.findByProjectIds([project.id])
      : [];
  const property = properties[0];
  let propertyClicks = [...weekTraffic.values()].reduce(
    (sum, week) => sum + week.clicks,
    0,
  );
  const unsplit = buckets.map((bucket) => ({
    date: bucket,
    ...weekTraffic.get(bucket)!,
  }));
  if (property) {
    const googleDays = await gscBrandDailyRepo.listUnsplitDaily(
      property.id,
      filters.country,
      source === "all" ? filters.startDate : first,
      source === "all" ? filters.endDate : last,
    );
    for (const day of googleDays) {
      const anchor =
        source === "all" ? bucketOfGoogle(day.date) : anchorOf(day.date);
      if (!anchor) continue;
      const week = unsplit.find((entry) => entry.date === anchor)!;
      week.clicks += day.clicks;
      week.impressions += day.impressions;
      propertyClicks += day.clicks;
    }
  }

  const loaded = await loadBrandSpec(project.id);
  if (!loaded.hasBrandTerms) {
    return {
      ...base,
      status: "no_terms",
      unsplit,
      totals: noTotals(propertyClicks),
    };
  }

  const googleRows: gscBrandDailyRepo.BrandDailyRow[] = [];
  if (property) {
    const state = await gscBrandDailyRepo.findRollupState(property.id);
    if (
      !state ||
      state.status !== "ready" ||
      state.rulesHash !== loaded.rulesHash
    ) {
      await enqueueBrandRollup({
        projectId: project.id,
        projectGscPropertyId: property.id,
        triggeredBy: "brand-split-read",
        full: true,
      });
      return {
        ...base,
        status: "rebuilding",
        unsplit,
        totals: noTotals(propertyClicks),
      };
    }
    googleRows.push(
      ...(await gscBrandDailyRepo.listBrandDaily(
        property.id,
        filters.country,
        source === "all" ? filters.startDate : first,
        source === "all" ? filters.endDate : last,
        loaded.rulesHash,
      )),
    );
  }

  const sums = new Map<string, { brand: SegmentSums; nonBrand: SegmentSums }>(
    buckets.map((bucket) => [
      bucket,
      { brand: emptySegmentSums(), nonBrand: emptySegmentSums() },
    ]),
  );
  let rows = 0;
  const wanted = new Set(anchors);
  for (const row of await bingQueryWeeklyRepo.weekRows(
    siteId,
    first,
    anchors[anchors.length - 1]!,
  )) {
    if (!wanted.has(row.anchor)) continue;
    const bucket = source === "all" ? gridOf(row.anchor) : row.anchor;
    if (bucket === undefined) continue;
    const segment = classifyBrand(row.key, loaded.spec);
    addBingWeekRow(
      sums.get(bucket)![segment === "brand" ? "brand" : "nonBrand"],
      row,
    );
    rows += 1;
  }
  for (const row of googleRows) {
    const anchor =
      source === "all" ? bucketOfGoogle(row.date) : anchorOf(row.date);
    if (!anchor) continue;
    addGoogleDay(
      sums.get(anchor)![row.segment === "brand" ? "brand" : "nonBrand"],
      row,
    );
    rows += 1;
  }
  if (rows === 0) {
    return {
      ...base,
      status: "no_data",
      unsplit,
      totals: noTotals(propertyClicks),
    };
  }

  const series: BrandSplitPoint[] = buckets.map((bucket) => ({
    date: bucket,
    brand: toSegment(sums.get(bucket)!.brand),
    nonBrand: toSegment(sums.get(bucket)!.nonBrand),
  }));
  return {
    ...base,
    status: "ready",
    series,
    unsplit,
    totals: {
      brandClicks: series.reduce((sum, point) => sum + point.brand.clicks, 0),
      nonBrandClicks: series.reduce(
        (sum, point) => sum + point.nonBrand.clicks,
        0,
      ),
      propertyClicks,
    },
    hiddenQueriesNote: true,
  };
}
