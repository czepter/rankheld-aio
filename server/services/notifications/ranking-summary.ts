import { componentLogger } from "#server/infra/logger";
import { sendEmail } from "#server/emails/send";
import { projectMailsAllowed } from "#server/services/notifications/mail-switch";
import type { EmailLocale } from "#server/emails/i18n";
import {
  rankingSummarySubject,
  type RankingSummaryProps,
  type SummaryFirstThisWeek,
  type SummaryGsc,
  type SummarySerp,
} from "#server/emails/templates/rankingSummary";
import { asSystem } from "#server/services/context";
import { getProjectRecommendations } from "#server/services/recommendations/report";
import { pickFirstThisWeek } from "./summary-first";
import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as projectRepo from "#server/repositories/project.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import { projectDomain } from "#server/services/serp/constants";
import { coverageOf } from "#server/services/serp/coverage";
import { isPositionKnown } from "~~/shared/utils/serp-coverage";
import { appLink } from "~~/shared/utils/oauth-locale";
import type { SerpTrendPoint } from "~~/shared/types/serp-rankings";
import {
  completeDayPair,
  isCompleteTrendDay,
  lastCompleteDay,
} from "~~/shared/utils/complete-day";
import {
  buildSerpTrend,
  getProjectSerpTrend,
  latestDayDeltas,
  loadCarriedPositions,
} from "#server/services/serp/trend";
import {
  getOwnDomainVisibilityDays,
  visibilityChange,
} from "#server/services/serp/competitor-board";
import { subtractDaysIso } from "#server/utils/date-window";
import { withDbRetry } from "#server/utils/db-retry";
import { releaseNotification, reserveNotification } from "./dedupe";
import {
  isoWeekNumber,
  lastCompleteWeek,
  previousWindow,
  ROWS_PER_TABLE,
  summarizeWeek,
  type KeywordWeek,
  type ReportWindow,
} from "./summary-rules";

const log = componentLogger("rankingSummary");

const DEDUPE_TTL_SECONDS = 60 * 60 * 24 * 6;

/** Percentage change, one decimal. Null when the prior window was empty. */
const percentDelta = (current: number, previous: number): number | null =>
  previous === 0
    ? null
    : Math.round(((current - previous) / previous) * 1000) / 10;

/**
 * Per-keyword rank on the last complete day of each week it was measured on;
 * days with an unknown position are left out of both weeks (RANKH-138).
 * `currentDay` and `previousDay` are each week's newest complete day, null
 * without one.
 *
 * Deliberately not `TrackedKeywordDto.change`, which compares the two most
 * recent measured DAYS — the right basis for a nightly alert and the wrong
 * one for a weekly report, where "+12" has to mean "vs. last week".
 */
export async function loadSummaryWeeks(
  projectId: number,
  domain: string,
  current: ReportWindow,
  previous: ReportWindow,
): Promise<{
  rows: KeywordWeek[];
  currentDay: string | null;
  previousDay: string | null;
  trend: SerpTrendPoint[];
}> {
  const positions = await loadCarriedPositions(
    projectId,
    domain,
    previous.startDate,
    current.endDate,
  );
  if (!positions) {
    return { rows: [], currentDay: null, previousDay: null, trend: [] };
  }
  const { serpKeywordIds, measurements, measurementDepth } = positions;
  const coverage = coverageOf(measurements, measurementDepth);
  const trend = buildSerpTrend(positions);
  const complete = trend.filter(isCompleteTrendDay);
  const days = new Set(complete.map((point) => point.date));
  const lastDayIn = (window: ReportWindow) =>
    lastCompleteDay(
      complete,
      (point) => point.date >= window.startDate && point.date <= window.endDate,
    )?.date ?? null;

  const keywordRows = await serpKeywordRepo.findByIds(serpKeywordIds);
  const volumeRows = await serpKeywordRepo.findVolumesByNormalizedKeywords([
    ...new Set(keywordRows.map((k) => k.normalizedKeyword)),
  ]);
  const volumeByKey = new Map(
    volumeRows.map((v) => [
      `${v.normalizedKeyword}:${v.locationCode}:${v.languageCode}`,
      v.searchVolume,
    ]),
  );

  // Rows arrive ordered by date, so the last write per window wins — that is
  // the week's closing rank, not an average. A keyword measured on Wednesday
  // and not again keeps Wednesday's rank rather than dropping out. A carried
  // rank stands for the week, but only a measurement made in it is compared.
  type Closing = {
    rank: number | null;
    measured: boolean;
    depth: number | null;
  };
  const currentRank = new Map<number, Closing>();
  const previousRank = new Map<number, Closing>();
  for (const row of positions.rows) {
    const rank = row.own.rank;
    const covered = coverage(row);
    // Only complete days: a unit with an unknown position leaves its day out.
    if (!days.has(row.date) || !isPositionKnown(rank, covered)) continue;
    const depth = covered.checkedDepth;
    if (row.date >= current.startDate && row.date <= current.endDate) {
      const measured = row.measuredOn >= current.startDate;
      currentRank.set(row.serpKeywordId, { rank, measured, depth });
    } else if (row.date >= previous.startDate && row.date <= previous.endDate) {
      const measured = row.measuredOn >= previous.startDate;
      previousRank.set(row.serpKeywordId, { rank, measured, depth });
    }
  }

  // The flags rather than `?? null`: a unit not measured in a week is
  // different from a row without the project's domain (unranked).
  // summarizeWeek keeps the two apart.
  const rows = keywordRows.map((unit) => {
    const now = currentRank.get(unit.id);
    const then = previousRank.get(unit.id);
    const position = now?.rank ?? null;
    const before = then?.rank ?? null;
    const measuredCurrent = now?.measured ?? false;
    const measuredPrevious = then?.measured ?? false;
    return {
      keyword: unit.keyword,
      position,
      previousPosition: before,
      measuredCurrent,
      measuredPrevious,
      standsCurrent: now !== undefined,
      depth: now?.depth ?? null,
      previousDepth: then?.depth ?? null,
      change:
        measuredCurrent &&
        measuredPrevious &&
        position !== null &&
        before !== null
          ? before - position
          : null,
      searchVolume:
        volumeByKey.get(
          `${unit.normalizedKeyword}:${unit.locationCode}:${unit.languageCode}`,
        ) ?? null,
    };
  });
  return {
    rows,
    currentDay: lastDayIn(current),
    previousDay: lastDayIn(previous),
    trend,
  };
}

/** The keyword rows of `loadSummaryWeeks`. */
export async function loadKeywordWeeks(
  projectId: number,
  domain: string,
  current: ReportWindow,
  previous: ReportWindow,
): Promise<KeywordWeek[]> {
  return (await loadSummaryWeeks(projectId, domain, current, previous)).rows;
}

/**
 * The Search Console block, over the period `gsc_daily` actually covers.
 *
 * That period ends at MAX(date), not at the report week's Sunday: Google's
 * lag drifts between two and three days, so a computed end date regularly
 * includes a day with no rows and under-reports the week's clicks. The mail
 * prints the range it used, which is why it can differ from the headline.
 */
export async function loadGscBlock(
  projectId: number,
): Promise<SummaryGsc | null> {
  const latestDate = await gscDailyRepo.latestDateByProjectId(projectId);
  if (!latestDate) return null;

  const window = {
    startDate: subtractDaysIso(latestDate, 6),
    endDate: latestDate,
  };
  const prior = previousWindow(window);

  const properties = await gscPropertyRepo.findByProjectIds([projectId]);
  const propertyIds = properties.map((p) => p.id);

  const [current, before, topQueries, priorQueries] = await Promise.all([
    gscDailyRepo.projectWindowAggregate(
      projectId,
      window.startDate,
      window.endDate,
    ),
    gscDailyRepo.projectWindowAggregate(
      projectId,
      prior.startDate,
      prior.endDate,
    ),
    gscDailyQueryRepo.topQueriesByClicksInWindow(
      propertyIds,
      window.startDate,
      window.endDate,
      ROWS_PER_TABLE,
    ),
    gscDailyQueryRepo.topQueriesByClicksInWindow(
      propertyIds,
      prior.startDate,
      prior.endDate,
      // Wider than the current top five: last week's ranking is a different
      // set, and a query that just entered the top five still has a prior
      // position worth showing.
      ROWS_PER_TABLE * 10,
    ),
  ]);

  if (current.dayCount === 0) return null;

  const priorPositionByQuery = new Map(
    priorQueries.map((q) => [q.query, q.position]),
  );

  return {
    periodStart: window.startDate,
    periodEnd: window.endDate,
    clicks: current.totalClicks,
    clicksDelta: percentDelta(current.totalClicks, before.totalClicks),
    impressions: current.totalImpressions,
    impressionsDelta: percentDelta(
      current.totalImpressions,
      before.totalImpressions,
    ),
    ctr: current.avgCtr,
    ctrDelta:
      before.dayCount === 0
        ? null
        : Math.round((current.avgCtr - before.avgCtr) * 10000) / 10000,
    position: current.avgPosition,
    positionDelta:
      before.dayCount === 0
        ? null
        : Math.round((current.avgPosition - before.avgPosition) * 10) / 10,
    topQueries: topQueries.map((q) => {
      const priorPosition = priorPositionByQuery.get(q.query);
      return {
        query: q.query,
        clicks: q.clicks,
        ctr: q.ctr,
        position: q.position,
        positionDelta:
          priorPosition === undefined
            ? null
            : Math.round((q.position - priorPosition) * 10) / 10,
      };
    }),
  };
}

/** The headline figures of the SERP overview for the reported week. */
export type WeekHeadline = Pick<
  SummarySerp,
  "visibility" | "visibilityDelta" | "avgPosition" | "avgPositionDelta"
>;

/**
 * Sichtbarkeit and Ø Position exactly as the SERP overview shows them for the
 * week with "previous" as comparison (RANKH-148): the newest complete day of
 * the week against the newest complete day of the week before, not a mean over
 * the week.
 *
 * Visibility comes from the own-domain exact-domain helper (matching the
 * competitor board's own row without loading competitors or top-100 JSONB on
 * normal projects); position comes from the daily trend (reused from
 * `loadSummaryWeeks` when preloaded) and `latestDayDeltas`. No complete day in
 * the week leaves both empty; none in the week before leaves only the changes
 * empty.
 */
export async function loadWeekHeadline(
  projectId: number,
  rootUrl: string,
  window: ReportWindow,
  preloaded?: { trend?: readonly SerpTrendPoint[] },
): Promise<WeekHeadline> {
  const domain = projectDomain(rootUrl);
  const prior = previousWindow(window);
  const [trendAll, visibilityDays] = await Promise.all([
    preloaded?.trend !== undefined
      ? preloaded.trend
      : getProjectSerpTrend(projectId, domain, prior.startDate, window.endDate),
    getOwnDomainVisibilityDays(projectId, rootUrl, {
      startDate: prior.startDate,
      endDate: window.endDate,
    }),
  ]);
  const inRange = (date: string, range: ReportWindow) =>
    date >= range.startDate && date <= range.endDate;
  const trend = trendAll.filter((point) => inRange(point.date, window));
  const trendBefore = trendAll.filter((point) => inRange(point.date, prior));
  const day = lastCompleteDay(trend, isCompleteTrendDay);
  const avgPositionDelta = latestDayDeltas(
    trend,
    trendBefore,
  ).latestAvgPositionDelta;

  if (!visibilityDays.hasAnyMeasurement) {
    return {
      visibility: null,
      visibilityDelta: null,
      avgPosition: day?.avgPosition ?? null,
      avgPositionDelta,
    };
  }

  // Exact-domain `asOf` / `asOfBefore` (subdomains do not count for
  // competitor-board visibility, so a subdomain hit on a short list can be a
  // complete trend day while leaving the exact-domain visibility day blank).
  const entriesIn = (range: ReportWindow) =>
    [...visibilityDays.days]
      .filter(([date]) => inRange(date, range))
      .map(([date, found]) => ({ date, day: found }));
  const { day: asOf, before: asOfBefore } = completeDayPair(
    entriesIn(window),
    entriesIn(prior),
    (entry) => entry.day !== null,
  );
  const now = asOf?.day ?? null;
  const before = asOfBefore?.day ?? null;

  return {
    visibility: now?.visibility ?? null,
    visibilityDelta:
      now && before
        ? visibilityChange(
            now.visibility,
            before.visibility,
            before.rankedCount > 0,
          )
        : null,
    avgPosition: day?.avgPosition ?? null,
    avgPositionDelta,
  };
}

export type RankingSummaryRunResult =
  | { status: "sent" }
  | {
      status: "skipped";
      reason: "no_keywords" | "deduped" | "mails_off" | "weekly_report_off";
    }
  | { status: "failed"; reason: "send_failed" };

export type RunRankingSummaryDeps = {
  baseUrl?: string;
  today?: string;
  reserve?: typeof reserveNotification;
  release?: typeof releaseNotification;
  send?: typeof sendEmail;
  /** Defaults to reading the stored Maßnahmen of the project. */
  loadFirstThisWeek?: (
    context: projectRepo.ProjectNotificationContextRow,
    baseUrl: string,
    locale: EmailLocale,
  ) => Promise<SummaryFirstThisWeek | null>;
};

function projectPath(projectCuid: string, rest: string): string {
  return `/project/${encodeURIComponent(projectCuid)}${rest}`;
}

export function recommendationsLink(
  baseUrl: string,
  projectCuid: string,
  locale: EmailLocale,
) {
  return appLink(baseUrl, projectPath(projectCuid, "/recommendations"), locale);
}

/**
 * "Diese Woche zuerst". Reads what the nightly job stored; a failure here
 * leaves the section out rather than the whole report.
 */
export async function loadFirstThisWeek(
  context: projectRepo.ProjectNotificationContextRow,
  baseUrl: string,
  locale: EmailLocale,
): Promise<SummaryFirstThisWeek | null> {
  try {
    const report = await withDbRetry(() =>
      getProjectRecommendations(
        asSystem("ranking-summary"),
        context.projectCuid,
      ),
    );

    return pickFirstThisWeek(
      report,
      recommendationsLink(baseUrl, context.projectCuid, locale),
    );
  } catch (error) {
    log.warn(
      { err: error, projectId: context.projectId },
      "could not read recommendations for the weekly summary",
    );
    return null;
  }
}

/**
 * The SERP overview with the reported week as its period, compared with the
 * week before: the page reads `startDate`, `endDate` and `compare` from the
 * URL, and the login keeps them in its redirect.
 */
export function rankingsLink(
  baseUrl: string,
  projectCuid: string,
  window: ReportWindow,
  locale: EmailLocale,
) {
  const query = new URLSearchParams({
    startDate: window.startDate,
    endDate: window.endDate,
    compare: "previous",
  });
  return appLink(
    baseUrl,
    projectPath(projectCuid, `/serp-tracking?${query}`),
    locale,
  );
}

/**
 * The card on the project settings that switches this report off. A query
 * parameter rather than a hash: the login redirect runs on the server, which
 * never sees a hash.
 */
export function weeklyReportSettingsLink(
  baseUrl: string,
  projectCuid: string,
  locale: EmailLocale,
) {
  return appLink(
    baseUrl,
    projectPath(projectCuid, "/settings/project?section=weekly-report"),
    locale,
  );
}

export async function runRankingSummaryForProject(
  context: projectRepo.ProjectNotificationContextRow,
  deps: RunRankingSummaryDeps = {},
): Promise<RankingSummaryRunResult> {
  if (!(await projectMailsAllowed(context))) {
    return { status: "skipped", reason: "mails_off" };
  }
  // Before anything is reserved: switched on again in the same week, the
  // report still goes out.
  if (!context.weeklyReportEnabled) {
    return { status: "skipped", reason: "weekly_report_off" };
  }
  const reserve = deps.reserve ?? reserveNotification;
  const release = deps.release ?? releaseNotification;
  const send = deps.send ?? sendEmail;
  const baseUrl =
    deps.baseUrl ?? process.env.BETTER_AUTH_URL ?? "http://localhost:9999";
  const today = deps.today ?? new Date().toISOString().slice(0, 10);
  // The language of the mail, and with it of every link in it.
  const locale: EmailLocale = context.ownerLocale ?? "en";

  const window = lastCompleteWeek(today);
  const prior = previousWindow(window);
  const domain = projectDomain(context.rootUrl);

  const { rows, currentDay, previousDay, trend } = await withDbRetry(() =>
    loadSummaryWeeks(context.projectId, domain, window, prior),
  );
  // No tracked keywords means no report — this mail is about rankings, and a
  // GSC-only project has the performance dashboard for its clicks.
  if (rows.length === 0) return { status: "skipped", reason: "no_keywords" };

  const [headline, gsc, firstThisWeek] = await Promise.all([
    withDbRetry(() =>
      loadWeekHeadline(context.projectId, context.rootUrl, window, { trend }),
    ),
    withDbRetry(() => loadGscBlock(context.projectId)),
    (deps.loadFirstThisWeek ?? loadFirstThisWeek)(context, baseUrl, locale),
  ]);

  const serp: SummarySerp = {
    ...summarizeWeek(rows, {
      current: currentDay !== null,
      previous: previousDay !== null,
    }),
    asOf: currentDay,
    ...headline,
  };

  // Keyed on the reported week, not on the send date: a worker that comes up
  // late on Tuesday still sends Monday's report exactly once.
  const key = `ranking-summary:${context.projectId}:${window.startDate}`;
  let reserved: boolean;
  try {
    reserved = await reserve(key, DEDUPE_TTL_SECONDS);
  } catch (error) {
    reserved = true;
    log.error({ err: error, key }, "dedupe reservation failed; sending anyway");
  }
  if (!reserved) return { status: "skipped", reason: "deduped" };

  const props: RankingSummaryProps = {
    projectName: context.projectName,
    weekNumber: isoWeekNumber(window.startDate),
    periodStart: window.startDate,
    periodEnd: window.endDate,
    link: rankingsLink(baseUrl, context.projectCuid, window, locale),
    serp,
    gsc,
    firstThisWeek,
    reportSettingsLink: weeklyReportSettingsLink(
      baseUrl,
      context.projectCuid,
      locale,
    ),
  };

  try {
    await send({
      template: "RankingSummary",
      to: context.ownerEmail,
      locale,
      subject: rankingSummarySubject(props, locale),
      props,
    });
  } catch (error) {
    log.error(
      { err: error, projectId: context.projectId },
      "weekly ranking summary email failed",
    );
    try {
      await release(key);
    } catch (releaseError) {
      log.error({ err: releaseError, key }, "failed to release reservation");
    }
    return { status: "failed", reason: "send_failed" };
  }

  log.info(
    { projectId: context.projectId, week: window.startDate },
    "sent weekly ranking summary",
  );
  return { status: "sent" };
}

export type RankingSummaryFanoutSummary = {
  projects: number;
  sent: number;
  skipped: number;
  failed: number;
};

export async function runRankingSummaries(
  deps: RunRankingSummaryDeps = {},
): Promise<RankingSummaryFanoutSummary> {
  const contexts = await withDbRetry(() =>
    projectRepo.listNotificationContexts(),
  );
  const summary: RankingSummaryFanoutSummary = {
    projects: contexts.length,
    sent: 0,
    skipped: 0,
    failed: 0,
  };

  for (const context of contexts) {
    try {
      const result = await runRankingSummaryForProject(context, deps);
      if (result.status === "sent") summary.sent += 1;
      else if (result.status === "skipped") summary.skipped += 1;
      else summary.failed += 1;
    } catch (error) {
      summary.failed += 1;
      log.error(
        { err: error, projectId: context.projectId },
        "weekly ranking summary failed for project",
      );
    }
  }

  return summary;
}

export {
  QUIET_WEEK_THRESHOLD,
  isoWeekNumber,
  lastCompleteWeek,
  pickTopRankings,
  previousWindow,
  ROWS_PER_TABLE,
  summarizeWeek,
  type KeywordWeek,
  type ReportWindow,
} from "./summary-rules";
