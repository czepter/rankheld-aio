import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import * as keywordQueryRepo from "#server/repositories/keyword-query.repo";
import * as pageRepo from "#server/repositories/page.repo";
import { openCriticalFindings } from "#server/services/audit/results";
import {
  getClsStatus,
  getInpStatus,
  getLcpStatus,
} from "#server/services/cwv/report";
import type { CwvStatus } from "#server/services/cwv/report";
import { projectDomain } from "#server/services/serp/constants";
import { listTrackedKeywordDtos } from "#server/services/serp/list";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { withDbRetry } from "#server/utils/db-retry";
import { statusBucket } from "#server/utils/project-pages";
import { UNASSIGNED_KEYWORD_NORMALIZED_QUERY } from "~~/shared/utils/project-unassigned-keyword";

export type AttentionSeverity = "danger" | "warning" | "muted";
export type AttentionSource = "gsc" | "serp" | "onpage";

export type AttentionItem = {
  key: string;
  severity: AttentionSeverity;
  source: AttentionSource;
  /** Plain German sentence; the count is rendered separately. */
  text: string;
  /** The same sentence as an i18n key, where there is one. */
  textKey?: string;
  count: number;
  /** Path relative to the project, with the relevant filter preselected. */
  path: string;
  actionLabel: string;
};

export type AttentionResult = { items: AttentionItem[] };

const worstCwvStatus = (
  statuses: Array<CwvStatus | null>,
): CwvStatus | null => {
  const present = statuses.filter(
    (status): status is CwvStatus => status !== null,
  );

  if (present.length === 0) return null;
  if (present.includes("poor")) return "poor";
  if (present.includes("needs-improvement")) return "needs-improvement";
  return "good";
};

/**
 * The Overall board's "Handlungsbedarf" list: what is broken right now,
 * across all three sources, each row a count plus the filtered view that
 * shows those exact rows.
 *
 * Counts come from the tables directly, never from a capped list — a count
 * that silently describes only the top 500 rows is worse than no count.
 * Items with a zero count are dropped: an empty list is the honest render for
 * a project with nothing wrong.
 */
export async function getProjectAttention(
  userId: string,
  projectCuid: string,
): Promise<AttentionResult> {
  const project = await requireOwnedProject(userId, projectCuid);

  const [pageRows, keywordQueryRows, trackedKeywords] = await withDbRetry(() =>
    Promise.all([
      pageRepo.listByProjectId(project.id),
      keywordQueryRepo.listByProjectId(project.id),
      listTrackedKeywordDtos(project.id, projectDomain(project.rootUrl ?? "")),
    ]),
  );

  const liveSitemapUrls = await pageRepo.findLiveSitemapMembershipUrlSet(
    project.id,
    pageRows.map((page) => page.url),
  );

  const cwvRuns = await cwvRunRepo.listByProjectIdOrderedByCapturedAtDesc(
    project.id,
  );
  const latestRunByPageId = new Map<number, (typeof cwvRuns)[number]>();
  for (const run of cwvRuns) {
    if (!latestRunByPageId.has(run.pageId))
      latestRunByPageId.set(run.pageId, run);
  }

  let httpErrors = 0;
  let sitemapMissing = 0;
  let cwvPoor = 0;

  for (const page of pageRows) {
    const bucket = statusBucket(page.statusCode);
    if (bucket === "4xx" || bucket === "5xx") httpErrors += 1;
    if (!liveSitemapUrls.has(page.url)) sitemapMissing += 1;

    const run = latestRunByPageId.get(page.id);
    if (!run) continue;

    const status = worstCwvStatus([
      run.lcp != null ? getLcpStatus(run.lcp) : null,
      run.inp != null ? getInpStatus(run.inp) : null,
      run.cls != null ? getClsStatus(run.cls) : null,
    ]);
    if (status === "poor") cwvPoor += 1;
  }

  // `change` is positive-is-better, so the previous position is
  // `position + change`. A keyword left the top 10 when it stood inside it
  // yesterday and does not today.
  const leftTop10 = trackedKeywords.filter((keyword) => {
    if (keyword.position === null || keyword.change === null) return false;
    const previous = keyword.position + keyword.change;
    return keyword.position > 10 && previous <= 10;
  }).length;

  const queriesWithoutTarget = keywordQueryRows.filter(
    (row) =>
      row.normalizedQuery !== UNASSIGNED_KEYWORD_NORMALIZED_QUERY &&
      row.targetPageId === null &&
      !row.targetPageUrl,
  ).length;

  const audit = await openCriticalFindings(project.id);

  const items: AttentionItem[] = [
    {
      key: "http-errors",
      severity: "danger",
      source: "onpage",
      text: "Seiten mit HTTP 4xx / 5xx",
      count: httpErrors,
      path: "/onpage/pages?httpStatus=4xx",
      actionLabel: "OnPage",
    },
    {
      key: "audit-critical",
      severity: "danger",
      source: "onpage",
      text: "Kritische Befunde im Site-Audit",
      textKey: "audit.attention.critical",
      count: audit?.count ?? 0,
      path: audit
        ? `/onpage/audit/${audit.runCuid}?tab=issues&severity=critical`
        : "/onpage/audit",
      actionLabel: "Site-Audit",
    },
    {
      key: "left-top-10",
      severity: "danger",
      source: "serp",
      text: "Keywords aus den Top 10 gefallen",
      count: leftTop10,
      path: "/serp-tracking",
      actionLabel: "SERP",
    },
    {
      key: "cwv-poor",
      severity: "warning",
      source: "onpage",
      text: "Seiten mit Core Web Vitals „Schlecht“",
      count: cwvPoor,
      path: "/onpage/pages",
      actionLabel: "Seiten",
    },
    {
      key: "sitemap-missing",
      severity: "warning",
      source: "onpage",
      text: "Seiten nicht in der Sitemap",
      count: sitemapMissing,
      path: "/onpage/sitemaps",
      actionLabel: "Sitemaps",
    },
    {
      key: "queries-without-target",
      severity: "muted",
      source: "gsc",
      text: "Suchanfragen ohne Ziel-Seite",
      count: queriesWithoutTarget,
      path: "/search-console/queries",
      actionLabel: "Suchanfragen",
    },
  ];

  return { items: items.filter((item) => item.count > 0) };
}
