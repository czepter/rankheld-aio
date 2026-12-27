/*
 * What the audit pages make of a run's results: the numbers, the trend, the
 * grouping of the checks and the state kept in the URL.
 */
import type {
  AuditCheckSummary,
  AuditPageQuery,
  AuditRunDto,
  AuditSeverity,
} from "~~/shared/types/audit";

import {
  auditComparisonOf,
  skippedComparisonOf,
} from "~~/shared/utils/audit-comparison";
import { formatCount, formatTimestampDay } from "~~/shared/utils/detail-format";
import type { SectionKpi } from "./section-state";

type Params = Record<string, string | number>;
type Translate = (key: string, params?: Params, plural?: number) => string;

export const SEVERITIES: AuditSeverity[] = ["critical", "warning", "info"];

export const SEVERITY_COLOR: Record<AuditSeverity, string> = {
  critical: "var(--red)",
  warning: "var(--orange)",
  info: "var(--grey-series)",
};

/** "04.12." */
export const shortDay = (value: string) =>
  formatTimestampDay(value).slice(0, 6);

const signed = (value: number) =>
  value > 0 ? `+${formatCount(value)}` : `−${formatCount(-value)}`;

/** More findings are worse, fewer are better. */
function findingChange(delta: number): Pick<SectionKpi, "change" | "tone"> {
  return {
    change: delta === 0 ? "±0" : signed(delta),
    tone: delta > 0 ? "worse" : delta < 0 ? "better" : "neutral",
  };
}

/** Pages, findings by severity and the mean response time of one run. */
export function runKpis(t: Translate, run: AuditRunDto): SectionKpi[] {
  const summary = run.summary;
  const comparison = auditComparisonOf(run);
  const pagesDelta = comparison
    ? run.pagesCrawled - comparison.previousPages
    : 0;

  return [
    {
      key: "checked",
      label: t("audit.counters.checked"),
      value: formatCount(run.pagesCrawled),
      change: pagesDelta ? signed(pagesDelta) : null,
      tone: "neutral",
      note: run.isComplete ? t("audit.kpi.complete") : t("audit.kpi.partial"),
    },
    ...SEVERITIES.map((severity): SectionKpi => {
      const count = summary?.findings?.bySeverity[severity];
      return {
        key: severity,
        label: t(`audit.kpi.${severity}`),
        value: count === undefined ? "—" : formatCount(count),
        ...(count !== undefined && comparison
          ? findingChange(
              comparison.changeBySeverity?.[severity] ??
                count - comparison.previousBySeverity[severity],
            )
          : { change: null, tone: "neutral" as const }),
      };
    }),
    {
      key: "responseTime",
      label: t("audit.kpi.responseTime"),
      value:
        typeof summary?.avgResponseTimeMs === "number"
          ? formatCount(summary.avgResponseTimeMs)
          : "—",
      unit: typeof summary?.avgResponseTimeMs === "number" ? "ms" : undefined,
      change: null,
      tone: "neutral",
      note: t("audit.kpi.of2xx"),
    },
  ];
}

/**
 * Why an ended run that is not complete has no comparison, when there was a
 * run to compare it with.
 */
export function skippedComparisonText(
  t: Translate,
  run: AuditRunDto,
  locale = "de",
): string | null {
  const skipped = skippedComparisonOf(run);
  if (!skipped?.previousStartedAt) return null;
  return t(
    "audit.run.notCompared",
    {
      pages: formatCount(run.pagesCrawled, locale),
      date: formatTimestampDay(skipped.previousStartedAt, locale),
    },
    run.pagesCrawled,
  );
}

/** The sentence under a run's title. */
export function runSentence(
  t: Translate,
  run: AuditRunDto,
  locale = "de",
): string {
  const parts = [
    t(
      run.isComplete ? "audit.run.sentenceComplete" : "audit.run.sentence",
      {
        pages: formatCount(run.pagesCrawled),
        url: run.startUrl,
      },
      run.pagesCrawled,
    ),
  ];
  const comparison = auditComparisonOf(run);
  if (comparison?.previousStartedAt) {
    parts.push(
      t("audit.run.compared", {
        date: formatTimestampDay(comparison.previousStartedAt, locale),
        new: t(
          "audit.run.comparedNew",
          { count: formatCount(comparison.totals.new, locale) },
          comparison.totals.new,
        ),
        fixed: formatCount(comparison.totals.fixed, locale),
      }),
    );
  }
  const skipped = skippedComparisonText(t, run, locale);
  if (skipped) parts.push(skipped);
  return parts.join(" ");
}

export type ChangeFilter = "new" | "open";

export type CheckGroup = {
  /** Null for the one list ordered by clicks. */
  severity: AuditSeverity | null;
  findings: number;
  checks: AuditCheckSummary[];
};

/**
 * The checks as the list shows them: grouped by severity, or in one list when
 * ordered by clicks. A check whose findings are all gone stays out unless a
 * previous run is what is asked about.
 */
export function checkGroups(
  checks: AuditCheckSummary[],
  options: {
    severity: AuditSeverity | null;
    change: ChangeFilter | null;
    byClicks: boolean;
  },
): CheckGroup[] {
  const countOf = (check: AuditCheckSummary) =>
    options.change ? (check[options.change] ?? 0) : check.count;
  const shown = checks.filter(
    (check) =>
      (!options.severity || check.severity === options.severity) &&
      countOf(check) > 0,
  );
  const group = (
    severity: AuditSeverity | null,
    list: AuditCheckSummary[],
  ): CheckGroup => ({
    severity,
    findings: list.reduce((sum, check) => sum + countOf(check), 0),
    checks: list,
  });
  if (options.byClicks) return shown.length ? [group(null, shown)] : [];
  return SEVERITIES.map((severity) =>
    group(
      severity,
      shown.filter((check) => check.severity === severity),
    ),
  ).filter((entry) => entry.checks.length > 0);
}

/** What to fix first: by severity, then by how often. */
export function fixFirst(checks: AuditCheckSummary[], limit = 5) {
  return checks.filter((check) => check.count > 0).slice(0, limit);
}

export type IssuesView = {
  severity: AuditSeverity | null;
  change: ChangeFilter | null;
  byClicks: boolean;
};

type Query = Record<string, unknown>;

const oneOf = <T extends string>(value: unknown, list: readonly T[]) =>
  list.includes(value as T) ? (value as T) : null;

export const issuesView = (query: Query): IssuesView => ({
  severity: oneOf(query.severity, SEVERITIES),
  change: oneOf(query.change, ["new", "open"] as const),
  byClicks: query.order === "clicks",
});

export const PAGE_SORTS = [
  "url",
  "status",
  "title",
  "h1",
  "words",
  "images",
  "responseTime",
  "clicks",
] as const;
export type PageSort = (typeof PAGE_SORTS)[number];

export type PagesView = {
  filters: AuditPageQuery;
  /** Null is the order of the crawl. */
  sort: PageSort | null;
  direction: "asc" | "desc";
};

const RESULTS = [
  "fetched",
  "redirected",
  "error_http",
  "error_network",
  "blocked",
  "rate_limited",
  "non_html",
] as const;

export function pagesView(query: Query): PagesView {
  const status = oneOf(query.status, ["2", "3", "4", "5"] as const);
  const result = oneOf(query.result, RESULTS);
  const words = oneOf(query.words, ["thin", "medium", "long"] as const);
  const filters: AuditPageQuery = {};
  if (typeof query.q === "string" && query.q) filters.q = query.q.slice(0, 200);
  if (status) filters.status = Number(status);
  if (result) filters.result = result;
  if (words) filters.words = words;
  if (query.missingAlt === "true") filters.missingAlt = true;
  if (query.slow === "true") filters.slow = true;
  if (query.noindex === "true") filters.noindex = true;
  if (query.missingTitle === "true") filters.missingTitle = true;
  if (query.missingDescription === "true") filters.missingDescription = true;
  return {
    filters,
    sort: oneOf(query.sort, PAGE_SORTS),
    direction: query.dir === "asc" ? "asc" : "desc",
  };
}

/** The query string of the pages endpoint for a view. */
export function pagesSearch(view: PagesView, cursor: number | null): string {
  const search = new URLSearchParams({ limit: "50" });
  for (const [key, value] of Object.entries(view.filters)) {
    search.set(key, String(value));
  }
  if (view.sort) {
    search.set("sort", view.sort);
    search.set("order", view.direction);
  }
  if (cursor !== null) search.set("cursor", String(cursor));
  return search.toString();
}

/** A column header was pressed: first the telling end, then the other. */
export function nextSort(
  view: PagesView,
  sort: PageSort,
): { sort: PageSort; dir: "asc" | "desc" } {
  const first = sort === "url" || sort === "title" ? "asc" : "desc";
  if (view.sort !== sort) return { sort, dir: first };
  return { sort, dir: view.direction === "asc" ? "desc" : "asc" };
}

/**
 * The audit line of the OnPage overview: what the latest completed run found,
 * or that there is none yet.
 */
export function overviewAuditLine(t: Translate, runs: AuditRunDto[]) {
  const done = runs.find((run) => run.status === "completed");
  if (!done) {
    return { cuid: null, text: t("audit.overviewLine.none") };
  }
  const date = formatTimestampDay(done.createdAt);
  const counts = done.summary?.findings?.bySeverity;
  return {
    cuid: done.cuid,
    text: counts
      ? t(
          "audit.overviewLine.counts",
          {
            date,
            critical: formatCount(counts.critical),
            warning: formatCount(counts.warning),
          },
          counts.warning,
        )
      : t("audit.overviewLine.run", { date }),
  };
}
