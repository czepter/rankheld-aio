/**
 * The OnPage area of a project link: the figures of the app's on-page overview,
 * from stored data only.
 */
import { listAuditRuns } from "#server/services/audit/runs";
import { asSystem } from "#server/services/context";
import { getProjectOnpageTrend } from "#server/services/performance/onpage-trend";
import { getProjectPagesTechnicalOverview } from "#server/services/performance/pages-list";
import { getStoredSitemapsReport } from "#server/services/sitemaps/report";
import {
  measuredRun,
  performanceScore,
} from "~~/shared/utils/audit-lighthouse-scores";
import {
  cwvDays,
  knowsPages,
  onpageBaselineDate,
  statusDays,
  worstSitemaps,
} from "~~/shared/utils/onpage-figures";
import { countOnpageProblems } from "~~/shared/utils/onpage-problems";
import {
  displayDomain,
  displayProjectRelativeUrl,
} from "~~/shared/utils/project-relative-url";

import type { ShareFigure, ShareOnpageData } from "~~/shared/types/share";
import type { ShareViewContext, ShareViewResult } from "./context";

/** As many runs as the app's page reads. */
const AUDIT_RUNS = 20;

const SITEMAP_STATE = { ok: "ok", warn: "warning", error: "error" } as const;

type Trend = Awaited<ReturnType<typeof getProjectOnpageTrend>>;
type Summary = NonNullable<Trend["summary"]>;

/** The app's strip: the newest rollup, its change since the first of the period. */
function figures(trend: Trend) {
  const summary =
    trend.summary && knowsPages(trend.summary) ? trend.summary : null;
  const baseline = summary === null ? null : onpageBaselineDate(trend);
  const figure = (
    key: "pagesLive" | "httpErrors" | "cwvGoodPct" | "sitemapCoveragePct",
  ): ShareFigure => {
    const value: Summary[typeof key] = summary ? summary[key] : null;
    const delta = baseline === null ? null : (trend.deltas[key] ?? null);
    if (value === null || delta === null) {
      return { value, compared: null, previous: null };
    }
    return {
      value,
      compared: value,
      previous: Math.round((value - delta) * 10) / 10,
    };
  };
  const strip = {
    pagesLive: figure("pagesLive"),
    httpErrors: figure("httpErrors"),
    cwvGoodPct: figure("cwvGoodPct"),
    sitemapCoveragePct: figure("sitemapCoveragePct"),
  };
  return {
    known: summary !== null,
    comparedOn: Object.values(strip).some((row) => row.previous !== null)
      ? baseline
      : null,
    ...strip,
  };
}

function lighthouseOf(
  runs: Awaited<ReturnType<typeof listAuditRuns>>["runs"],
): ShareOnpageData["lighthouse"] {
  const run = measuredRun(
    runs.filter((row) => row.status !== "queued" && row.status !== "running"),
  );
  if (!run) return null;
  const device =
    performanceScore(run, "mobile") !== null ? "mobile" : "desktop";
  const averages = run.summary?.lighthouse?.averages?.[device] ?? null;
  return {
    measuredOn: run.createdAt.toISOString().slice(0, 10),
    device,
    performance: performanceScore(run, device),
    accessibility: averages?.accessibility ?? null,
    bestPractices: averages?.bestPractices ?? null,
    seo: averages?.seo ?? null,
  };
}

export async function buildOnpageView(
  context: ShareViewContext,
): Promise<ShareViewResult<ShareOnpageData>> {
  const { projectCuid, rootUrl, from, to, now } = context;
  const system = asSystem("share-onpage");
  const filters = {
    country: "all",
    startDate: from,
    endDate: to,
    compare: "previous" as const,
  };
  const [trend, technical, sitemapReport, audit] = await Promise.all([
    getProjectOnpageTrend(system, projectCuid, filters),
    getProjectPagesTechnicalOverview(system, projectCuid, filters, now),
    getStoredSitemapsReport(system, projectCuid),
    listAuditRuns(system, projectCuid, { limit: AUDIT_RUNS }),
  ]);

  const { known, ...strip } = figures(trend);
  const status = statusDays(trend.trend);
  const cwv = cwvDays(trend.trend);
  const lighthouse = lighthouseOf(audit.runs);
  /* Sitemaps the owner ignored stay off the public page. */
  const sitemaps = worstSitemaps(
    sitemapReport.sitemaps.filter((row) => row.state !== "ignored"),
  ).map((row) => ({
    path: displayProjectRelativeUrl(row.url, displayDomain(rootUrl)),
    urls: row.discovered,
    readOn: row.lastRead ?? null,
    state: SITEMAP_STATE[row.status],
  }));

  const newest = [
    known ? trend.measuredOn : null,
    status.at(-1)?.date,
    cwv.at(-1)?.date,
    lighthouse?.measuredOn,
    ...sitemaps.map((row) => row.readOn),
  ]
    .filter((day): day is string => Boolean(day))
    .sort()
    .at(-1);

  return {
    updatedAt: newest ? `${newest}T00:00:00.000Z` : null,
    data: {
      ...strip,
      lighthouse,
      status,
      cwv,
      problems: countOnpageProblems(technical.pages).map((type) => ({
        key: type.key,
        pages: type.pages.length,
      })),
      sitemaps,
    },
  };
}
