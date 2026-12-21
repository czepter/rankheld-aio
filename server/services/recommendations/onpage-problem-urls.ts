/**
 * Every URL behind one on-page problem, with where the address is linked or
 * listed. Problems that "Maßnahmen" counts are answered from the URL list the
 * recommendation job stored with the count, so both say the same number.
 */
import * as auditLinkRepo from "#server/repositories/audit-link.repo";
import * as auditPageRepo from "#server/repositories/audit-page.repo";
import * as auditRunRepo from "#server/repositories/audit-run.repo";
import * as gscDailyPageRepo from "#server/repositories/gsc-daily-page.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as pageRepo from "#server/repositories/page.repo";
import * as inspectionRepo from "#server/repositories/page-inspection-event.repo";
import * as ruleRepo from "#server/repositories/recommendation-rule.repo";
import * as runRepo from "#server/repositories/recommendation-run.repo";
import { normalizeAuditUrl } from "#server/services/audit/urls";
import { getProjectPagesTechnicalOverview } from "#server/services/performance/pages-list";
import { requireProjectAccess } from "#server/services/projects/access";
import { subtractDaysIso } from "#server/utils/date-window";
import { normalizeProjectPerformanceRequestDateRange } from "#server/utils/project-performance-filters";
import type {
  RecommendationRuleKey,
  RecommendationRuleUrl,
} from "~~/shared/types/recommendations";
import { ONPAGE_PROBLEM_MATCHERS } from "~~/shared/utils/onpage-problems";

import { WINDOW_DAYS } from "./types";

export const ONPAGE_PROBLEMS = [
  "httpError",
  "notFound",
  "clientError",
  "serverError",
  "noindex",
  "canonicalElsewhere",
  "notInSitemap",
  "cwvPoor",
  "cwvNeedsImprovement",
  "httpNot2xx",
  "sitemapNot2xx",
] as const;

export type OnpageProblem = (typeof ONPAGE_PROBLEMS)[number];

export const PROBLEM_URLS_DEFAULT_LIMIT = 50;
export const PROBLEM_URLS_MAX_LIMIT = 200;
/** Linking pages named per URL; `linkedFromCount` says how many there are. */
const LINK_SOURCES_PER_URL = 10;
/** Search Console keeps 16 months; older days cannot exist. */
const SEARCH_CONSOLE_RETENTION_DAYS = 487;

type RuleSource = {
  rule: RecommendationRuleKey;
  /** The rule's param holding this problem's share of the count. */
  countParam?: "serverErrors";
  /** The problem is a part of the rule's URLs. */
  matches?: (entry: RecommendationRuleUrl) => boolean;
  /** `count` of the rule does not describe this problem. */
  noCount?: boolean;
};

/** The problems a recommendation rule counts, whole or in part. */
const RULE_SOURCES: Partial<Record<OnpageProblem, RuleSource>> = {
  httpError: { rule: "fix-http-errors" },
  notFound: {
    rule: "fix-http-errors",
    matches: ONPAGE_PROBLEM_MATCHERS.notFound,
    noCount: true,
  },
  clientError: {
    rule: "fix-http-errors",
    matches: ONPAGE_PROBLEM_MATCHERS.clientError,
    noCount: true,
  },
  serverError: {
    rule: "fix-http-errors",
    countParam: "serverErrors",
    matches: ONPAGE_PROBLEM_MATCHERS.serverError,
  },
  noindex: { rule: "fix-noindex-with-traffic" },
  canonicalElsewhere: { rule: "fix-canonical-elsewhere" },
  notInSitemap: { rule: "tidy-sitemap-missing" },
};

export type OnpageProblemUrl = RecommendationRuleUrl & {
  /** Pages of the latest site audit that link here, capped. */
  linkedFrom: Array<{ url: string; anchor: string; via?: string }>;
  linkedFromCount: number;
  /** Addresses of the latest site audit that redirect here. */
  redirectedFrom: string[];
  /** Sitemaps that currently list the URL. */
  inSitemaps: string[];
  /** Pages Google reported a link on, from the latest URL inspection. */
  googleReferringUrls: string[];
  /** Latest day (YYYY-MM-DD) the URL appears in Search Console data. */
  searchConsoleLastSeen: string | null;
  /** False: nothing Rankheld has read says where this address comes from. */
  sourceKnown: boolean;
};

export type OnpageProblemUrlsResult = {
  problem: OnpageProblem;
  basis: "recommendation" | "live";
  /** When the recommendation was computed; null when read live. */
  computedAt: string | null;
  recommendation: { rule: RecommendationRuleKey; count: number | null } | null;
  total: number;
  offset: number;
  nextOffset: number | null;
  linkSources: {
    status: "ok" | "no_audit" | "pruned";
    auditRunDate: string | null;
  };
  urls: OnpageProblemUrl[];
};

type ProblemList = Pick<
  OnpageProblemUrlsResult,
  "basis" | "computedAt" | "recommendation"
> & { entries: RecommendationRuleUrl[] };

async function loadRuleUrls(
  projectId: number,
  rule: RecommendationRuleKey,
  window: { startDate: string; endDate: string },
): Promise<RecommendationRuleUrl[]> {
  if (rule === "tidy-sitemap-missing") {
    return (await pageRepo.countNotInAnySitemap(projectId)).urls;
  }
  const properties = await gscPropertyRepo.findByProjectIds([projectId]);
  const kind = {
    "fix-http-errors": "http-errors",
    "fix-noindex-with-traffic": "noindex",
    "fix-canonical-elsewhere": "canonical-elsewhere",
  } as const;

  return (
    await pageRepo.ruleFacts(
      projectId,
      properties.map((property) => property.id),
      window,
      kind[rule as keyof typeof kind],
    )
  ).urls;
}

async function ruleProblemList(
  projectId: number,
  source: RuleSource,
  now: Date,
): Promise<ProblemList> {
  const [run, row] = await Promise.all([
    runRepo.findByProject(projectId),
    ruleRepo.findByKey(projectId, source.rule),
  ]);
  const countOf = () => {
    if (source.noCount) return null;
    if (!row) return 0;
    return source.countParam
      ? Number(row.params[source.countParam] ?? 0)
      : row.count;
  };
  const narrow = (entries: RecommendationRuleUrl[]) =>
    source.matches ? entries.filter(source.matches) : entries;

  // A computed project without a row for the rule had nothing to count. A row
  // without URLs is from before they were stored.
  if (run && (!row || row.urls)) {
    return {
      basis: "recommendation",
      computedAt: (row?.computedAt ?? run.computedAt).toISOString(),
      recommendation: { rule: source.rule, count: countOf() },
      entries: narrow(row?.urls ?? []),
    };
  }

  const today = now.toISOString().slice(0, 10);
  const window =
    run?.windowStart && run.windowEnd
      ? { startDate: run.windowStart, endDate: run.windowEnd }
      : {
          startDate: subtractDaysIso(today, WINDOW_DAYS - 1),
          endDate: today,
        };

  return {
    basis: "live",
    computedAt: null,
    recommendation: row ? { rule: source.rule, count: countOf() } : null,
    entries: narrow(await loadRuleUrls(projectId, source.rule, window)),
  };
}

/** The problems no rule counts, judged like the filters of the pages list. */
async function liveProblemList(
  userId: string,
  projectCuid: string,
  problem: keyof typeof ONPAGE_PROBLEM_MATCHERS,
  now: Date,
): Promise<ProblemList> {
  const overview = await getProjectPagesTechnicalOverview(
    userId,
    projectCuid,
    {
      country: "all",
      compare: "previous",
      ...normalizeProjectPerformanceRequestDateRange({}, now),
    },
    now,
  );

  return {
    basis: "live",
    computedAt: null,
    recommendation: null,
    entries: overview.pages
      .filter(ONPAGE_PROBLEM_MATCHERS[problem])
      .map((page) => ({
        url: page.url,
        statusCode: page.statusCode,
        checkedAt: page.lastStatusCheckAt,
        clicks: page.clicks,
      }))
      .sort((a, b) => b.clicks - a.clicks || a.url.localeCompare(b.url)),
  };
}

async function searchConsoleLastSeen(
  projectId: number,
  urls: string[],
  today: string,
): Promise<Map<string, string>> {
  const properties = await gscPropertyRepo.findByProjectIds([projectId]);

  return gscDailyPageRepo.lastSeenByPageUrls(
    properties.map((property) => property.id),
    urls,
    subtractDaysIso(today, SEARCH_CONSOLE_RETENTION_DAYS),
  );
}

/** Where each URL of one result page is linked, redirected from or listed. */
async function withSources(
  projectId: number,
  entries: RecommendationRuleUrl[],
  now: Date,
): Promise<Pick<OnpageProblemUrlsResult, "linkSources" | "urls">> {
  const run = await auditRunRepo.findLatestCompleted(projectId);
  const usable = run && !run.prunedAt ? run : null;
  const urls = entries.map((entry) => entry.url);
  // The audit stores one spelling per address; the page list may hold another.
  const auditUrl = (url: string) => normalizeAuditUrl(url) ?? url;
  const targets = [...new Set(urls.map(auditUrl))];

  const redirects = usable
    ? await auditPageRepo.redirectSources(usable.id, targets)
    : [];
  const redirectsByTarget = Map.groupBy(redirects, (row) => row.redirectTo);
  const today = now.toISOString().slice(0, 10);
  const [links, sitemaps, referrers, searchConsole] = await Promise.all([
    usable
      ? auditLinkRepo.sourcesByTargets(
          usable.id,
          targets.map((target) => ({
            target,
            aliases: (redirectsByTarget.get(target) ?? []).map(
              (row) => row.url,
            ),
          })),
          LINK_SOURCES_PER_URL,
        )
      : Promise.resolve([]),
    pageRepo.findLiveSitemapsByUrls(projectId, urls),
    inspectionRepo.listLatestReferrersByUrls(projectId, urls),
    searchConsoleLastSeen(projectId, urls, today),
  ]);

  const linksByTarget = new Map(links.map((row) => [row.target, row]));
  const referrersByUrl = new Map(
    referrers.map((row) => [row.url, row.referringUrls ?? []]),
  );

  return {
    linkSources: {
      status: usable ? "ok" : run ? "pruned" : "no_audit",
      auditRunDate: run?.finishedAt?.toISOString().slice(0, 10) ?? null,
    },
    urls: entries.map((entry) => {
      const target = auditUrl(entry.url);
      const redirectedFrom = (redirectsByTarget.get(target) ?? []).map(
        (row) => row.url,
      );
      const linked = linksByTarget.get(target);
      const linkedFrom = linked?.sources ?? [];
      const linkedFromCount = linked?.total ?? 0;
      const inSitemaps = sitemaps.get(entry.url) ?? [];
      const googleReferringUrls = referrersByUrl.get(entry.url) ?? [];

      return {
        ...entry,
        linkedFrom,
        linkedFromCount,
        redirectedFrom,
        inSitemaps,
        googleReferringUrls,
        searchConsoleLastSeen: searchConsole.get(entry.url) ?? null,
        sourceKnown:
          linkedFromCount > 0 ||
          redirectedFrom.length > 0 ||
          inSitemaps.length > 0 ||
          googleReferringUrls.length > 0 ||
          searchConsole.has(entry.url),
      };
    }),
  };
}

/**
 * One page of the URLs behind an on-page problem. `userId` must be able to
 * read the project; a project it cannot see answers like a missing one.
 */
export async function listOnpageProblemUrls(
  userId: string,
  projectCuid: string,
  options: { problem: OnpageProblem; limit?: number; offset?: number },
  now: Date = new Date(),
): Promise<OnpageProblemUrlsResult> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const { problem } = options;
  const limit = Math.min(
    Math.max(options.limit ?? PROBLEM_URLS_DEFAULT_LIMIT, 1),
    PROBLEM_URLS_MAX_LIMIT,
  );
  const offset = Math.max(options.offset ?? 0, 0);

  const source = RULE_SOURCES[problem];
  const list = source
    ? await ruleProblemList(project.id, source, now)
    : await liveProblemList(
        userId,
        projectCuid,
        problem as keyof typeof ONPAGE_PROBLEM_MATCHERS,
        now,
      );
  const { entries, ...state } = list;
  const next = offset + limit;

  return {
    problem,
    ...state,
    total: entries.length,
    offset,
    nextOffset: next < entries.length ? next : null,
    ...(await withSources(project.id, entries.slice(offset, next), now)),
  };
}
