import * as annotationRepo from "#server/repositories/annotation.repo";
import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as serpMeasurementRepo from "#server/repositories/serp-measurement.repo";
import * as serpOwnPositionRepo from "#server/repositories/serp-own-position.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { isoDay } from "#server/services/annotations/window";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  cached,
  redisMilestoneCache,
  searchConsoleCacheKey,
  serpCacheKey,
  type MilestoneCache,
} from "#server/services/milestones/cache";
import { projectDomain } from "#server/services/serp/constants";
import { getProjectSerpTrend } from "#server/services/serp/trend";
import type {
  MilestoneIssue,
  MilestonePoint,
  MilestonesResponse,
} from "~~/shared/types/milestones";
import {
  buildTrack,
  fillDays,
  runningCount,
  slidingSum,
} from "~~/shared/utils/milestones";

const keep = (previous: number | null) => previous ?? 0;
const zero = () => 0;

type SearchConsoleSeries = {
  clicks: MilestonePoint[];
  impressions: MilestonePoint[];
};
type SerpSeries = { top10: MilestonePoint[]; top1: MilestonePoint[] };
/** A source with no series yet, and whether that is more than waiting. */
type Pending = { pending: MilestoneIssue | null };
const waiting: Pending = { pending: null };
const DAY_MS = 86_400_000;

/**
 * What a property without any stored day shows. A finished sync that stored
 * nothing (a site Google has no impressions for yet) is a series of zeros from
 * the sync day; a failed one is flagged; otherwise the first fetch is still to
 * come.
 */
function withoutRows(
  properties: readonly gscPropertyRepo.GscPropertyRow[],
  today: string,
): SearchConsoleSeries | Pending {
  const completed = properties.filter(
    (property) => property.lastSyncStatus === "completed",
  );
  if (completed.length > 0) {
    const days = completed.map((property) =>
      property.lastSyncAt ? isoDay(property.lastSyncAt) : today,
    );
    const first = days.reduce((a, b) => (a < b ? a : b));
    const zeros = fillDays([], first > today ? today : first, today, zero);
    return { clicks: zeros, impressions: zeros.map((point) => ({ ...point })) };
  }
  const failed = properties.some(
    (property) =>
      property.lastSyncStatus === "failed" ||
      property.lastSyncStatus === "error",
  );
  return failed ? { pending: "failed" } : waiting;
}

/**
 * Daily Search Console clicks and impressions from the first stored day to the
 * newest stored day (not to today: Google delivers late). A day without a row
 * counts as zero. `missing` without a property; without a stored day see
 * `withoutRows`.
 */
async function searchConsoleDaily(
  projectId: number,
  today: string,
  cache: MilestoneCache,
): Promise<SearchConsoleSeries | "missing" | Pending> {
  const properties = await gscPropertyRepo.findByProjectIds([projectId]);
  const propertyIds = properties.map((property) => property.id);
  if (propertyIds.length === 0) return "missing";

  const start = await gscDailyRepo.coverageStartDate(projectId);
  const end = start
    ? await gscDailyRepo.latestDateByPropertyIds(propertyIds)
    : null;
  if (!start || !end) return withoutRows(properties, today);
  // Rows dated after today are not part of the series.
  const last = end > today ? today : end;
  if (last < start) return withoutRows(properties, today);
  const stamp = await gscDailyRepo.dayStamp(propertyIds, end);

  return cached(
    cache,
    searchConsoleCacheKey(projectId, propertyIds, start, last, stamp),
    async () => {
      const rows = await gscDailyRepo.dailyAggregateByDateRangeChunked(
        propertyIds,
        start,
        last,
        "all",
      );
      const asPoints = (field: "clicks" | "impressions") =>
        fillDays(
          rows.map((row) => ({
            date: String(row.date).slice(0, 10),
            value: Number(row[field] ?? 0) || 0,
          })),
          start,
          last,
          zero,
        );
      return {
        clicks: slidingSum(asPoints("clicks")),
        impressions: slidingSum(asPoints("impressions")),
      };
    },
  );
}

/**
 * Keywords in the top 10 and in first place per day, from the same daily trend
 * the SERP overview draws: a weekly or monthly keyword keeps its last result
 * between measurements, and a day that could not be measured completely
 * (`null`) keeps the value of the day before instead of reading as zero.
 * `missing` without tracked keywords, waiting until one has a ranking, and
 * `incomplete` when rankings are stored but none gave a usable count.
 */
async function serpDaily(
  projectId: number,
  rootUrl: string,
  today: string,
  cache: MilestoneCache,
): Promise<SerpSeries | "missing" | Pending> {
  const tracked =
    await trackedKeywordRepo.listActiveSerpKeywordIdsByProject(projectId);
  const units = [...new Set(tracked.map((row) => row.serpKeywordId))];
  if (units.length === 0) return "missing";

  const start = await serpOwnPositionRepo.firstRankingDate(units, projectId);
  if (!start) return waiting;
  const latest = await serpOwnPositionRepo.latestRankingDate(units, projectId);
  if (!latest) return waiting;
  const domain = projectDomain(rootUrl);
  const [rankings, finishedAt] = await Promise.all([
    serpOwnPositionRepo.countRankingsOn(units, latest, projectId),
    serpMeasurementRepo.latestFinishedAtOn(units, latest),
  ]);

  const series = await cached<SerpSeries | null>(
    cache,
    serpCacheKey(
      projectId,
      units,
      domain,
      start,
      latest,
      today,
      `${rankings}:${finishedAt}`,
    ),
    async () => {
      const trend = await getProjectSerpTrend(projectId, domain, start, today);
      const known = (field: "top10" | "top1") =>
        trend.flatMap((point) =>
          point[field] === null
            ? []
            : [{ date: point.date, value: point[field] }],
        );
      const top10 = known("top10");
      if (top10.length === 0) return null;

      const first = top10[0]!.date;
      const end = trend.at(-1)!.date;
      return {
        top10: fillDays(top10, first, end, keep),
        top1: fillDays(known("top1"), first, end, keep),
      };
    },
  );
  return series ?? { pending: "incomplete" };
}

/** The track of one series of a source, or of why there is none. */
const trackOf = <K extends string>(
  key: MilestoneKey,
  source: Record<K, MilestonePoint[]> | "missing" | Pending,
  field: K,
) => {
  if (source === "missing") return buildTrack(key, null);
  if ("pending" in source) return buildTrack(key, "pending", source.pending);
  return buildTrack(key, source[field]);
};

/** GET /api/projects/[cuid]/milestones. */
export async function getMilestones(
  userId: string,
  projectCuid: string,
  now: Date = new Date(),
  cache: MilestoneCache = redisMilestoneCache,
): Promise<MilestonesResponse> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const today = isoDay(now);

  const [searchConsole, serp, doneDays] = await Promise.all([
    searchConsoleDaily(project.id, today, cache),
    serpDaily(project.id, project.rootUrl, today, cache),
    annotationRepo.listDoneMeasureDaysByProject(project.id),
  ]);

  // A measure may be dated a day ahead; one dated later is not counted yet.
  const tomorrow = isoDay(new Date(now.getTime() + DAY_MS));
  const counted = doneDays.filter((day) => day <= tomorrow);
  const last = counted.at(-1) ?? today;

  return {
    tracks: [
      trackOf("clicks", searchConsole, "clicks"),
      trackOf("impressions", searchConsole, "impressions"),
      trackOf("top10", serp, "top10"),
      trackOf("top1", serp, "top1"),
      buildTrack(
        "measures",
        runningCount(counted, counted[0] ?? today, last > today ? last : today),
      ),
    ],
  };
}
