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
import * as serpOwnPositionRepo from "#server/repositories/serp-own-position.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { projectDomain } from "#server/services/serp/constants";
import {
  completeOwnPositions,
  ownPositionDomain,
} from "#server/services/serp/own-positions";
import { loadCoverage } from "#server/services/serp/coverage";
import { isPositionKnown } from "~~/shared/utils/serp-coverage";
import { getProjectSerpComparison } from "#server/services/serp/trend";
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
 * Per-keyword rank on the last measured day of each week.
 *
 * Deliberately not `TrackedKeywordDto.change`, which compares the two most
 * recent measured DAYS — the right basis for a nightly alert and the wrong
 * one for a weekly report, where "+12" has to mean "vs. last week".
 */
export async function loadKeywordWeeks(
  projectId: number,
  domain: string,
  current: ReportWindow,
  previous: ReportWindow,
): Promise<KeywordWeek[]> {
  const tracked =
    await trackedKeywordRepo.listActiveSerpKeywordIdsByProject(projectId);
  const serpKeywordIds = [...new Set(tracked.map((t) => t.serpKeywordId))];
  if (serpKeywordIds.length === 0) return [];

  const [keywordRows, rankingRows] = await Promise.all([
    serpKeywordRepo.findByIds(serpKeywordIds),
    serpOwnPositionRepo
      .listRange(
        serpKeywordIds,
        ownPositionDomain(domain),
        previous.startDate,
        current.endDate,
        projectId,
      )
      .then((found) => completeOwnPositions(found, domain, projectId)),
  ]);

  const { coverage } = await loadCoverage(
    projectId,
    serpKeywordIds,
    previous.startDate,
    current.endDate,
  );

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
  // and not again keeps Wednesday's rank rather than dropping out.
  const currentRank = new Map<number, number | null>();
  const previousRank = new Map<number, number | null>();
  for (const row of rankingRows) {
    const rank = row.own.rank;
    // A day whose list ended early without the page says nothing (RANKH-115).
    if (!isPositionKnown(rank, coverage(row))) continue;
    if (row.date >= current.startDate && row.date <= current.endDate) {
      currentRank.set(row.serpKeywordId, rank);
    } else if (row.date >= previous.startDate && row.date <= previous.endDate) {
      previousRank.set(row.serpKeywordId, rank);
    }
  }

  // `has` rather than `?? null`: a unit with no row in a week was not
  // measured, which is different from a row without the project's domain
  // (unranked). summarizeWeek keeps the two apart.
  return keywordRows.map((unit) => {
    const position = currentRank.get(unit.id) ?? null;
    const before = previousRank.get(unit.id) ?? null;
    return {
      keyword: unit.keyword,
      position,
      previousPosition: before,
      measuredCurrent: currentRank.has(unit.id),
      measuredPrevious: previousRank.has(unit.id),
      change: position !== null && before !== null ? before - position : null,
      searchVolume:
        volumeByKey.get(
          `${unit.normalizedKeyword}:${unit.locationCode}:${unit.languageCode}`,
        ) ?? null,
    };
  });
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

export type RankingSummaryRunResult =
  | { status: "sent" }
  | { status: "skipped"; reason: "no_keywords" | "deduped" | "mails_off" }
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
  ) => Promise<SummaryFirstThisWeek | null>;
};

function recommendationsLink(baseUrl: string, projectCuid: string) {
  return `${baseUrl.replace(/\/+$/, "")}/project/${encodeURIComponent(projectCuid)}/recommendations`;
}

/**
 * "Diese Woche zuerst". Reads what the nightly job stored; a failure here
 * leaves the section out rather than the whole report.
 */
export async function loadFirstThisWeek(
  context: projectRepo.ProjectNotificationContextRow,
  baseUrl: string,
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
      recommendationsLink(baseUrl, context.projectCuid),
    );
  } catch (error) {
    log.warn(
      { err: error, projectId: context.projectId },
      "could not read recommendations for the weekly summary",
    );
    return null;
  }
}

function rankingsLink(baseUrl: string, projectCuid: string) {
  return `${baseUrl.replace(/\/+$/, "")}/project/${encodeURIComponent(projectCuid)}/serp-tracking`;
}

export async function runRankingSummaryForProject(
  context: projectRepo.ProjectNotificationContextRow,
  deps: RunRankingSummaryDeps = {},
): Promise<RankingSummaryRunResult> {
  if (!(await projectMailsAllowed(context))) {
    return { status: "skipped", reason: "mails_off" };
  }
  const reserve = deps.reserve ?? reserveNotification;
  const release = deps.release ?? releaseNotification;
  const send = deps.send ?? sendEmail;
  const baseUrl =
    deps.baseUrl ?? process.env.BETTER_AUTH_URL ?? "http://localhost:9999";
  const today = deps.today ?? new Date().toISOString().slice(0, 10);

  const window = lastCompleteWeek(today);
  const prior = previousWindow(window);
  const domain = projectDomain(context.rootUrl);

  const rows = await withDbRetry(() =>
    loadKeywordWeeks(context.projectId, domain, window, prior),
  );
  // No tracked keywords means no report — this mail is about rankings, and a
  // GSC-only project has the performance dashboard for its clicks.
  if (rows.length === 0) return { status: "skipped", reason: "no_keywords" };

  const [comparison, gsc, firstThisWeek] = await Promise.all([
    withDbRetry(() =>
      getProjectSerpComparison(context.projectId, domain, {
        startDate: window.startDate,
        endDate: window.endDate,
        compare: "previous",
      }),
    ),
    withDbRetry(() => loadGscBlock(context.projectId)),
    (deps.loadFirstThisWeek ?? loadFirstThisWeek)(context, baseUrl),
  ]);

  const serp: SummarySerp = {
    ...summarizeWeek(rows),
    visibility: comparison.summary.visibilityScore,
    visibilityDelta: comparison.deltas.visibilityScoreDelta,
    avgPosition: comparison.summary.avgPosition,
    avgPositionDelta: comparison.deltas.avgPositionDelta,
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

  const locale: EmailLocale = context.ownerLocale ?? "en";
  const props: RankingSummaryProps = {
    projectName: context.projectName,
    weekNumber: isoWeekNumber(window.startDate),
    periodStart: window.startDate,
    periodEnd: window.endDate,
    link: rankingsLink(baseUrl, context.projectCuid),
    serp,
    gsc,
    firstThisWeek,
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
