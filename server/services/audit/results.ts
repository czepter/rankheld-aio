/** What a run found, as its owner reads it. */

import * as findingRepo from "#server/repositories/audit-finding.repo";
import * as pageRepo from "#server/repositories/audit-page.repo";
import type {
  AuditPageFilters,
  AuditPageSort,
} from "#server/repositories/audit-page.repo";
import * as runRepo from "#server/repositories/audit-run.repo";
import type { AuditRunRow } from "#server/repositories/audit-run.repo";
import { shiftIsoDate } from "#server/services/annotations/window";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";

import { AUDIT_CHECKS, GRAPH_CHECKS } from "./checks/registry";
import {
  DEEP_PAGE_DEPTH,
  SLOW_RESPONSE_MS,
  THIN_CONTENT_WORDS,
} from "./checks/thresholds";
import { findRun } from "./runs";

import type {
  AuditCheckList,
  AuditCheckSummary,
  AuditFindingDto,
  AuditFindingList,
  AuditPageList,
  AuditPageQuery,
  AuditSeverity,
} from "~~/shared/types/audit";
import {
  auditComparisonOf,
  isComparableRun,
} from "~~/shared/utils/audit-comparison";

export { AUDIT_PAGE_SORTS } from "#server/repositories/audit-page.repo";
export type { AuditPageSort };

export const CLICK_DAYS = 28;
/** Pages with more words than this are "many words" in the filter. */
const LONG_CONTENT_WORDS = 500;
/** What a later 2xx of the page can overtake. */
export const OVERTAKABLE = ["blocked-page", "broken-page", "server-error"];

const SEVERITY_ORDER: AuditSeverity[] = ["critical", "warning", "info"];

export const clicksSince = (now = new Date()) =>
  shiftIsoDate(now.toISOString().slice(0, 10), -CLICK_DAYS);

const bySeverity = (
  a: { severity: AuditSeverity },
  b: { severity: AuditSeverity },
) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity);

/** Unknown clicks sort last. */
const byClicks = (a: number | null, b: number | null) => (b ?? -1) - (a ?? -1);

export async function listFindingChecks(
  actor: Actor,
  projectCuid: string,
  runCuid: string,
  options: { sort?: "severity" | "clicks" } = {},
): Promise<AuditCheckList> {
  const { project, run } = await findRun(
    actor,
    projectCuid,
    runCuid,
    "project.read",
  );
  const comparison = auditComparisonOf(run);
  const rows = await findingRepo.summarizeByCheck({
    runId: run.id,
    projectId: project.id,
    clicksSince: clicksSince(),
  });
  const checks: AuditCheckSummary[] = rows.map((row) => ({
    checkId: row.checkId,
    severity: row.severity,
    count: row.count,
    new: comparison ? row.new : null,
    open: comparison ? row.open : null,
    fixed: comparison ? (comparison.byCheck[row.checkId]?.fixed ?? 0) : null,
    clicks28d: row.clicks,
  }));

  // A check whose every finding is gone still has something to say.
  for (const [checkId, change] of Object.entries(comparison?.byCheck ?? {})) {
    if (change.fixed === 0 || checks.some((c) => c.checkId === checkId)) {
      continue;
    }
    const severity = AUDIT_CHECKS.find((c) => c.id === checkId)?.severity;
    if (!severity) continue;
    checks.push({
      checkId,
      severity,
      count: 0,
      new: 0,
      open: 0,
      fixed: change.fixed,
      clicks28d: null,
    });
  }

  checks.sort((a, b) =>
    options.sort === "clicks"
      ? byClicks(a.clicks28d, b.clicks28d) || bySeverity(a, b)
      : bySeverity(a, b) ||
        b.count - a.count ||
        a.checkId.localeCompare(b.checkId),
  );
  return {
    checks,
    pruned: run.prunedAt !== null,
    evaluated: run.summary?.findings !== undefined,
  };
}

type FindingListRow = Awaited<ReturnType<typeof findingRepo.list>>[number];

/** `compared`: whether the run is compared with one before it. */
export function viewOfFinding(
  row: FindingListRow,
  compared = true,
): AuditFindingDto {
  return {
    checkId: row.checkId,
    severity: row.severity,
    url: row.url,
    value: row.value,
    change: !compared || row.isNew === null ? null : row.isNew ? "new" : "open",
    pageCuid: row.pageCuid,
    pageUrl: row.pageUrl,
    clicks28d: row.clicks,
    resolved: row.answeredSince
      ? { at: row.checkedAt!.toISOString(), status: row.checkedStatus! }
      : null,
  };
}

export async function listFindingUrls(
  actor: Actor,
  projectCuid: string,
  runCuid: string,
  checkId: string,
  options: {
    cursor?: number;
    limit: number;
    change?: "new" | "open";
    sort?: "url" | "clicks";
  },
): Promise<AuditFindingList> {
  const { project, run } = await findRun(
    actor,
    projectCuid,
    runCuid,
    "project.read",
  );
  if (!AUDIT_CHECKS.some((check) => check.id === checkId)) {
    throw new ServiceError(404, "Unknown check");
  }
  const compared = isComparableRun(run);
  const filter = {
    runId: run.id,
    checkIds: [checkId],
    // Without a comparison nothing is new or open.
    change: compared ? options.change : undefined,
  };
  const offset = options.cursor ?? 0;
  const rows = await findingRepo.list({
    ...filter,
    projectId: project.id,
    clicksSince: clicksSince(),
    finishedAt: run.finishedAt ?? new Date(),
    overtakable: OVERTAKABLE,
    sort: options.sort ?? "url",
    offset,
    limit: options.limit,
  });
  const total = await findingRepo.countMatching(filter);
  const next = offset + rows.length;
  return {
    findings: rows.map((row) => viewOfFinding(row, compared)),
    total,
    nextCursor: next < total ? next : null,
  };
}

const orphansKnown = (run: AuditRunRow) =>
  GRAPH_CHECKS["orphan-page"].applies({
    isComplete: run.isComplete,
    excludePaths: run.options.excludePaths,
  });

export function pageFilters(
  query: AuditPageQuery,
  ids?: number[],
  /** Whether the run knows every link, which orphans need. */
  orphansKnown = true,
): AuditPageFilters {
  return {
    none: query.orphan && !orphansKnown ? true : undefined,
    q: query.q?.trim() || undefined,
    statusClass: query.status,
    result: query.result,
    missingAlt: query.missingAlt,
    wordsAtMost:
      query.words === "thin"
        ? THIN_CONTENT_WORDS - 1
        : query.words === "medium"
          ? LONG_CONTENT_WORDS
          : undefined,
    wordsAtLeast:
      query.words === "medium"
        ? THIN_CONTENT_WORDS
        : query.words === "long"
          ? LONG_CONTENT_WORDS + 1
          : undefined,
    slowerThanMs: query.slow ? SLOW_RESPONSE_MS : undefined,
    noindex: query.noindex,
    missingTitle: query.missingTitle,
    missingDescription: query.missingDescription,
    orphan: query.orphan,
    depth:
      query.depth === undefined
        ? undefined
        : {
            at: Math.min(query.depth, DEEP_PAGE_DEPTH),
            orMore: query.depth >= DEEP_PAGE_DEPTH,
          },
    notInSitemap: query.notInSitemap,
    ids,
  };
}

type SearchRow = Awaited<ReturnType<typeof pageRepo.search>>[number];

export function viewOfPage({
  runId: _run,
  pageId: _page,
  clicks,
  ...page
}: SearchRow) {
  return {
    ...page,
    fetchedAt: page.fetchedAt.toISOString(),
    clicks28d: clicks,
  };
}

export async function listAuditPages(
  actor: Actor,
  projectCuid: string,
  runCuid: string,
  options: {
    cursor?: number;
    limit: number;
    order?: "asc" | "desc";
    sort?: AuditPageSort;
    filters?: AuditPageQuery;
  },
): Promise<AuditPageList> {
  const { project, run } = await findRun(
    actor,
    projectCuid,
    runCuid,
    "project.read",
  );
  const sort = options.sort ?? "crawl";
  const keyset = sort === "crawl";
  const filters = pageFilters(
    options.filters ?? {},
    undefined,
    orphansKnown(run),
  );
  const offset = keyset ? 0 : (options.cursor ?? 0);
  const rows = await pageRepo.search({
    runId: run.id,
    projectId: project.id,
    clicksSince: clicksSince(),
    filters,
    sort,
    direction: options.order,
    after: keyset ? options.cursor : undefined,
    offset,
    limit: options.limit + 1,
  });
  const pages = rows.slice(0, options.limit);
  const checks = await findingRepo.listChecksByPages(
    run.id,
    pages.map((page) => page.id),
  );
  const more = rows.length > options.limit;
  return {
    pages: pages.map((page) => ({
      ...viewOfPage(page),
      findings: checks
        .filter((check) => check.auditPageId === page.id)
        .map(({ checkId, severity, value }) => ({ checkId, severity, value }))
        .sort(bySeverity),
    })),
    total: await pageRepo.countMatching(run.id, filters),
    nextCursor: !more
      ? null
      : keyset
        ? pages.at(-1)!.id
        : offset + pages.length,
  };
}

/** Critical findings of the last completed run that still stand. */
export async function openCriticalFindings(
  projectId: number,
): Promise<{ runCuid: string; count: number } | null> {
  const run: AuditRunRow | null = await runRepo.findLatestCompleted(projectId);
  if (!run?.finishedAt) return null;
  return {
    runCuid: run.cuid,
    count: await findingRepo.countOpen({
      runId: run.id,
      severity: "critical",
      finishedAt: run.finishedAt,
      overtakable: OVERTAKABLE,
    }),
  };
}

/* ── Everything at once, for exports ────────────────────────────────────── */

export async function exportFindings(
  actor: Actor,
  projectCuid: string,
  runCuid: string,
  options: {
    checkIds?: string[];
    severity?: AuditSeverity;
    change?: "new" | "open";
    limit: number;
  },
) {
  const { project, run } = await findRun(
    actor,
    projectCuid,
    runCuid,
    "project.read",
  );
  const compared = isComparableRun(run);
  const filter = {
    runId: run.id,
    checkIds: options.checkIds,
    severity: options.severity,
    change: compared ? options.change : undefined,
  };
  const rows = await findingRepo.list({
    ...filter,
    projectId: project.id,
    clicksSince: clicksSince(),
    finishedAt: run.finishedAt ?? new Date(),
    overtakable: OVERTAKABLE,
    sort: "url",
    limit: options.limit,
  });
  return {
    // Stable: within a severity the rows keep their order by check and URL.
    rows: rows.map((row) => viewOfFinding(row, compared)).sort(bySeverity),
    total: await findingRepo.countMatching(filter),
    date: run.startedAt ?? run.createdAt,
  };
}

export async function exportPages(
  actor: Actor,
  projectCuid: string,
  runCuid: string,
  options: {
    filters: AuditPageQuery;
    ids?: number[];
    sort?: AuditPageSort;
    direction?: "asc" | "desc";
    limit: number;
  },
) {
  const { project, run } = await findRun(
    actor,
    projectCuid,
    runCuid,
    "project.read",
  );
  const filters = pageFilters(options.filters, options.ids, orphansKnown(run));
  const rows = await pageRepo.search({
    runId: run.id,
    projectId: project.id,
    clicksSince: clicksSince(),
    filters,
    sort: options.sort,
    direction: options.direction,
    limit: options.limit,
  });
  return {
    rows: rows.map((row) => ({ ...viewOfPage(row), findings: [] })),
    total: await pageRepo.countMatching(run.id, filters),
    date: run.startedAt ?? run.createdAt,
  };
}
