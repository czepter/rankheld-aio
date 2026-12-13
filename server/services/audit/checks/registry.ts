/**
 * Every check of the site audit: its id, severity, scope and pure rule. A rule
 * gives the measured value of a finding or `null`. The texts are the i18n keys
 * `audit.checks.<id>.title|explanation|fix`. Ids are never renamed; a retired
 * check keeps its id reserved.
 */

import { forbidsIndexing } from "#server/services/crawl/extract-page-signals";
import { matchWords, mentions } from "~~/shared/utils/target-match";

import { normalizeAuditUrl } from "../urls";
import * as limit from "./thresholds";

import type {
  AuditCrawlResult,
  AuditSeverity,
  AuditStopReason,
} from "~~/shared/types/audit";
import {
  STRUCTURED_DATA_CHECK_IDS,
  type StructuredDataGroup,
  type StructuredDataSummary,
} from "~~/shared/types/structured-data";

export type AuditCheckScope = "page" | "group" | "graph" | "run";
export type FindingValue = Record<string, unknown>;

/** What a page rule reads of an `audit_pages` row. */
export type PageFacts = {
  url: string;
  crawlResult: AuditCrawlResult;
  statusCode: number | null;
  blockReason: "forbidden" | "challenge" | null;
  responseTimeMs: number | null;
  title: string | null;
  canonicalUrl: string | null;
  canonicalHeader: string | null;
  metaRobots: string | null;
  xRobotsTag: string | null;
  noindex: boolean | null;
  metaDescription: string | null;
  h1Count: number | null;
  h1Texts: string[] | null;
  headingSequence: string | null;
  wordCount: number | null;
  contentHash: string | null;
  imageCount: number | null;
  imagesMissingAlt: number | null;
  internalLinkCount: number | null;
  externalLinkCount: number | null;
  htmlTruncated: boolean | null;
  rendered: boolean;
  hasAppRoot: boolean | null;
  scriptCount: number | null;
  structuredData: StructuredDataSummary | null;
  clickDepth: number | null;
  headingOutline?: { level: number; text: string }[] | null;
  keywordHits?: number | null;
  /** The keyword and place the page is meant for, where one was confirmed. */
  target?: { keyword: string; place: string | null } | null;
  /** `null` where the project names no brand to compare the title with. */
  brandOnlyTitle?: boolean | null;
};

export type PageTraits = {
  /** Fetched, 2xx, HTML and read: what the content checks are about. */
  content: boolean;
  indexable: boolean;
  /** Looks empty only because nothing ran its scripts. */
  renderSuspected: boolean;
};

const length = (text: string) => [...text].length;

const pointsElsewhere = (canonical: string | null, url: string) =>
  canonical !== null && (normalizeAuditUrl(canonical) ?? canonical) !== url;

/** The canonical that leads away from the page, if one does. */
function otherCanonical(page: PageFacts): string | null {
  return (
    [page.canonicalUrl, page.canonicalHeader].find((canonical) =>
      pointsElsewhere(canonical, page.url),
    ) ?? null
  );
}

export function traitsOf(page: PageFacts): PageTraits {
  const status = page.statusCode ?? 0;
  const content =
    page.crawlResult === "fetched" &&
    status >= 200 &&
    status <= 299 &&
    page.wordCount !== null;
  return {
    content,
    indexable: content && !page.noindex && otherCanonical(page) === null,
    renderSuspected:
      content &&
      !page.rendered &&
      page.hasAppRoot === true &&
      (page.scriptCount ?? 0) > 0 &&
      page.wordCount! < limit.RENDER_SUSPECT_WORDS &&
      !page.headingSequence &&
      (page.internalLinkCount ?? 0) + (page.externalLinkCount ?? 0) === 0 &&
      (page.imageCount ?? 0) === 0,
  };
}

export type PageCheck = {
  id: string;
  severity: AuditSeverity;
  /** Not judged on a page suspected to need rendering. */
  needsBody?: boolean;
  /** Not judged on a cut document. */
  needsWholeDocument?: boolean;
  /** Which pages it can say anything about; content pages when left out. */
  applies?: (page: PageFacts, traits: PageTraits) => boolean;
  rule: (page: PageFacts, traits: PageTraits) => FindingValue | null;
};

const anyAnswer = () => true;
const onIndexable = (_: PageFacts, traits: PageTraits) => traits.indexable;
const onSuccess = (page: PageFacts) =>
  (page.statusCode ?? 0) >= 200 && (page.statusCode ?? 0) <= 299;

/** At most one of the four answers a URL can fail with. */
function answerOf(page: PageFacts) {
  const status = page.statusCode ?? 0;
  if (page.crawlResult === "blocked") return "blocked";
  if (status === 429) return "rate-limited";
  if (status >= 500) return "server-error";
  return status >= 400 ? "broken" : null;
}

const statusWhen =
  (answer: ReturnType<typeof answerOf>) =>
  (page: PageFacts): FindingValue | null =>
    answerOf(page) === answer ? { status: page.statusCode } : null;

/** A rule that only looks at content pages. */
const onContent =
  (rule: PageCheck["rule"]): PageCheck["rule"] =>
  (page, traits) =>
    traits.content ? rule(page, traits) : null;

function tooLong(text: string | null, max: number): number | null {
  const size = text ? length(text) : 0;
  return size > max ? size : null;
}

function tooShort(text: string | null, min: number): number | null {
  const size = text ? length(text) : 0;
  return size > 0 && size < min ? size : null;
}

const measured = (size: number | null, key: string, text: string | null) =>
  size === null ? null : { length: size, [key]: text };

/** Whether the page's JSON-LD describes this rich result feature at all. */
const hasFeature =
  (feature: Exclude<StructuredDataGroup, "invalid-json">) =>
  (page: PageFacts, traits: PageTraits) =>
    traits.content &&
    !!page.structuredData?.features.some((entry) => entry.feature === feature);

/** The codes a page's JSON-LD earns for one rich result feature. */
const featureMessages =
  (
    feature: Exclude<StructuredDataGroup, "invalid-json">,
    kind: "errors" | "warnings",
  ): PageCheck["rule"] =>
  (page, traits) => {
    if (!traits.content) return null;
    const found = page.structuredData?.features.find(
      (entry) => entry.feature === feature,
    );
    return found && found[kind].length > 0
      ? { codes: found[kind], items: found.items }
      : null;
  };

export const PAGE_CHECKS: PageCheck[] = [
  {
    id: "blocked-page",
    severity: "critical",
    applies: anyAnswer,
    rule: (page) =>
      answerOf(page) === "blocked"
        ? { status: page.statusCode, signal: page.blockReason ?? "forbidden" }
        : null,
  },
  {
    id: "server-error",
    severity: "critical",
    applies: anyAnswer,
    rule: statusWhen("server-error"),
  },
  {
    id: "missing-title",
    severity: "critical",
    rule: onContent((page) => (page.title ? null : {})),
  },
  {
    id: "javascript-rendering-suspected",
    severity: "warning",
    rule: (page, traits) =>
      traits.renderSuspected
        ? { words: page.wordCount, scripts: page.scriptCount }
        : null,
  },
  {
    id: "rate-limited-page",
    severity: "warning",
    applies: anyAnswer,
    rule: statusWhen("rate-limited"),
  },
  {
    id: "broken-page",
    severity: "warning",
    applies: anyAnswer,
    rule: statusWhen("broken"),
  },
  {
    id: "missing-meta-description",
    severity: "warning",
    rule: onContent((page) => (page.metaDescription ? null : {})),
  },
  {
    id: "missing-h1",
    severity: "warning",
    needsBody: true,
    needsWholeDocument: true,
    rule: onContent((page) => (page.h1Count === 0 ? {} : null)),
  },
  {
    id: "multiple-h1",
    severity: "warning",
    needsBody: true,
    rule: onContent((page) =>
      (page.h1Count ?? 0) > 1
        ? { count: page.h1Count, texts: page.h1Texts ?? [] }
        : null,
    ),
  },
  {
    id: "canonical-conflict",
    severity: "warning",
    rule: onContent((page) => {
      const { canonicalUrl: html, canonicalHeader: header } = page;
      if (!html || !header) return null;
      return (normalizeAuditUrl(html) ?? html) ===
        (normalizeAuditUrl(header) ?? header)
        ? null
        : { html, header };
    }),
  },
  {
    id: "thin-content",
    severity: "warning",
    applies: onIndexable,
    needsBody: true,
    needsWholeDocument: true,
    rule: (page, traits) =>
      traits.indexable && page.wordCount! < limit.THIN_CONTENT_WORDS
        ? { words: page.wordCount }
        : null,
  },
  {
    id: "images-missing-alt",
    severity: "warning",
    needsBody: true,
    rule: onContent((page) =>
      (page.imagesMissingAlt ?? 0) > 0
        ? { missing: page.imagesMissingAlt, total: page.imageCount }
        : null,
    ),
  },
  {
    id: "no-outgoing-links",
    severity: "warning",
    applies: onIndexable,
    needsBody: true,
    needsWholeDocument: true,
    rule: (page, traits) =>
      traits.indexable &&
      (page.internalLinkCount ?? 0) + (page.externalLinkCount ?? 0) === 0
        ? {}
        : null,
  },
  {
    id: "title-too-long",
    severity: "info",
    rule: onContent((page) =>
      measured(
        tooLong(page.title, limit.TITLE_MAX_LENGTH),
        "title",
        page.title,
      ),
    ),
  },
  {
    id: "title-too-short",
    severity: "info",
    rule: onContent((page) =>
      measured(
        tooShort(page.title, limit.TITLE_MIN_LENGTH),
        "title",
        page.title,
      ),
    ),
  },
  {
    id: "meta-description-too-long",
    severity: "info",
    rule: onContent((page) =>
      measured(
        tooLong(page.metaDescription, limit.DESCRIPTION_MAX_LENGTH),
        "description",
        page.metaDescription,
      ),
    ),
  },
  {
    id: "meta-description-too-short",
    severity: "info",
    rule: onContent((page) =>
      measured(
        tooShort(page.metaDescription, limit.DESCRIPTION_MIN_LENGTH),
        "description",
        page.metaDescription,
      ),
    ),
  },
  {
    id: "heading-order-skip",
    severity: "info",
    needsBody: true,
    rule: onContent((page) => {
      const levels = [...(page.headingSequence ?? "")].map(Number);
      const at = levels.findIndex(
        (level, i) => i > 0 && level - levels[i - 1]! > 1,
      );
      return at === -1 ? null : { from: levels[at - 1], to: levels[at] };
    }),
  },
  {
    id: "slow-response",
    severity: "info",
    applies: onSuccess,
    rule: (page) => {
      const status = page.statusCode ?? 0;
      return status >= 200 &&
        status <= 299 &&
        (page.responseTimeMs ?? 0) > limit.SLOW_RESPONSE_MS
        ? { ms: page.responseTimeMs }
        : null;
    },
  },
  {
    id: "noindex-page",
    severity: "info",
    rule: onContent((page) => {
      if (!page.noindex) return null;
      const meta = (page.metaRobots ?? "").split(", ").find(forbidsIndexing);
      return meta
        ? { source: "meta", directive: meta }
        : { source: "header", directive: page.xRobotsTag };
    }),
  },
  {
    id: "canonicalized-page",
    severity: "info",
    rule: onContent((page) => {
      const target = otherCanonical(page);
      return target ? { target } : null;
    }),
  },
  {
    id: "deep-page",
    severity: "info",
    rule: onContent((page) =>
      (page.clickDepth ?? 0) >= limit.DEEP_PAGE_DEPTH
        ? { depth: page.clickDepth }
        : null,
    ),
  },
  {
    id: STRUCTURED_DATA_CHECK_IDS["invalid-json"].errors,
    severity: "warning",
    needsWholeDocument: true,
    applies: (page, traits) =>
      traits.content && (page.structuredData?.blocks ?? 0) > 0,
    rule: onContent((page) =>
      (page.structuredData?.parseErrors ?? 0) > 0
        ? {
            count: page.structuredData!.parseErrors,
            blocks: page.structuredData!.blocks,
          }
        : null,
    ),
  },
  ...(["breadcrumb", "product-snippet", "merchant-listing"] as const).flatMap(
    (feature) => [
      {
        id: STRUCTURED_DATA_CHECK_IDS[feature].errors,
        severity: "warning" as const,
        applies: hasFeature(feature),
        rule: featureMessages(feature, "errors"),
      },
      {
        id: STRUCTURED_DATA_CHECK_IDS[feature].warnings!,
        severity: "info" as const,
        applies: hasFeature(feature),
        rule: featureMessages(feature, "warnings"),
      },
    ],
  ),
];

/* ── Keyword and place ──────────────────────────────────────────────────── */

type Missing = "keyword" | "place";

/** What of the page's target `text` does not name. */
function missingFrom(
  text: string,
  target: NonNullable<PageFacts["target"]>,
): Missing[] {
  const missing: Missing[] = [];
  if (!mentions(text, target.keyword)) missing.push("keyword");
  if (target.place && !mentions(text, target.place)) missing.push("place");
  return missing;
}

const hasTarget: PageCheck["applies"] = (page, traits) =>
  traits.content && !!page.target;

/** A text of the page that has to name keyword and place. */
const namesTarget =
  (field: "title" | "metaDescription", key: string): PageCheck["rule"] =>
  (page, traits) => {
    const text = page[field];
    if (!traits.content || !page.target || !text) return null;
    const missing = missingFrom(text, page.target);
    return missing.length > 0 ? { [key]: text, ...page.target, missing } : null;
  };

const TARGET_PAGE_CHECKS: PageCheck[] = [
  {
    id: "target-title",
    severity: "warning",
    applies: hasTarget,
    rule: namesTarget("title", "title"),
  },
  {
    id: "title-brand-only",
    severity: "warning",
    applies: (page, traits) => traits.content && page.brandOnlyTitle != null,
    rule: onContent((page) =>
      page.brandOnlyTitle ? { title: page.title } : null,
    ),
  },
  {
    id: "target-description",
    severity: "warning",
    applies: hasTarget,
    rule: namesTarget("metaDescription", "description"),
  },
  {
    id: "target-h1",
    severity: "warning",
    needsBody: true,
    applies: hasTarget,
    rule: onContent((page) => {
      const texts = page.h1Texts ?? [];
      const keyword = page.target?.keyword;
      if (!keyword || texts.length === 0) return null;
      return texts.some((text) => mentions(text, keyword))
        ? null
        : { texts, keyword };
    }),
  },
  {
    id: "target-headings",
    severity: "warning",
    needsBody: true,
    needsWholeDocument: true,
    applies: (page, traits) =>
      traits.content && !!page.target && !!page.headingOutline,
    rule: onContent((page) => {
      const { target, headingOutline: outline } = page;
      if (!target || !outline) return null;
      const named = outline.map((h) => missingFrom(h.text, target));
      const missing = (["keyword", "place"] as const).filter(
        (part) =>
          (part === "keyword" || !!target.place) &&
          named.every((left) => left.includes(part)),
      );
      return missing.length > 0
        ? { ...target, missing, headings: outline.length }
        : null;
    }),
  },
  {
    id: "target-keyword-stuffing",
    severity: "warning",
    needsBody: true,
    applies: (page, traits) =>
      traits.content && !!page.target && page.keywordHits != null,
    rule: onContent((page) => {
      const { target, keywordHits: hits, wordCount: words } = page;
      if (!target || hits == null || !words) return null;
      const density = (hits * matchWords(target.keyword).length) / words;
      return hits >= limit.STUFFING_MIN_HITS && density > limit.STUFFING_DENSITY
        ? {
            keyword: target.keyword,
            hits,
            words,
            density: Math.round(density * 1_000) / 10,
            threshold: limit.STUFFING_DENSITY * 100,
          }
        : null;
    }),
  },
];

PAGE_CHECKS.push(...TARGET_PAGE_CHECKS);

/* ── Duplicates ─────────────────────────────────────────────────────────── */

export type DuplicateColumn = "title" | "metaDescription" | "contentHash";

export type GroupCheck = {
  id: string;
  severity: AuditSeverity;
  column: DuplicateColumn;
  needsBody?: boolean;
  needsWholeDocument?: boolean;
  /** Whether a page can share this with others at all. */
  eligible: (page: PageFacts, traits: PageTraits) => boolean;
  rule: (member: {
    text: string;
    words: number | null;
    size: number;
    /** The other URLs of the group, a few of them. */
    others: string[];
  }) => FindingValue | null;
};

export const GROUP_CHECKS: GroupCheck[] = [
  {
    id: "duplicate-title",
    severity: "warning",
    column: "title",
    eligible: (page, traits) => traits.indexable && !!page.title,
    rule: ({ text, size, others }) =>
      size > 1 ? { title: text, size, others } : null,
  },
  {
    id: "duplicate-meta-description",
    severity: "warning",
    column: "metaDescription",
    eligible: (page, traits) => traits.indexable && !!page.metaDescription,
    rule: ({ text, size, others }) =>
      size > 1 ? { description: text, size, others } : null,
  },
  {
    id: "duplicate-content",
    severity: "warning",
    column: "contentHash",
    needsBody: true,
    needsWholeDocument: true,
    eligible: (page, traits) =>
      traits.content && !!page.contentHash && page.wordCount! > 0,
    rule: ({ words, size, others }) =>
      size > 1 ? { words, size, others } : null,
  },
];

/**
 * What one page raises on its own, and which groups it can belong to. Checks
 * that need the whole body are left out where it was not read.
 */
export function judgePage(page: PageFacts) {
  const traits = traitsOf(page);
  const judged = (check: {
    needsBody?: boolean;
    needsWholeDocument?: boolean;
  }) =>
    !(check.needsBody && traits.renderSuspected) &&
    !(check.needsWholeDocument && page.htmlTruncated === true);

  const groups = GROUP_CHECKS.filter(
    (check) => judged(check) && check.eligible(page, traits),
  );
  return {
    findings: PAGE_CHECKS.filter(judged).flatMap((check) => {
      const value = check.rule(page, traits);
      return value
        ? [{ checkId: check.id, severity: check.severity, value }]
        : [];
    }),
    groups: groups.map((check) => check.column),
    /** Page and group checks that cannot say anything about this page. */
    unchecked: [
      ...PAGE_CHECKS.filter(
        (check) =>
          !(judged(check) && (check.applies?.(page, traits) ?? traits.content)),
      ),
      ...GROUP_CHECKS.filter((check) => !groups.includes(check)),
    ].map((check) => check.id),
  };
}

/* ── Links, redirects, orphans ──────────────────────────────────────────── */

export type RedirectRow = {
  id: number;
  url: string;
  redirectTo: string;
  statusCode: number | null;
  targetStatus: number | null;
};

export type RedirectFinding = { row: RedirectRow; value: FindingValue };

/** Follows the redirects of a run: its chains and its loops. */
export function redirectPaths(rows: RedirectRow[]): {
  chains: RedirectFinding[];
  loops: RedirectFinding[];
} {
  const byUrl = new Map(rows.map((row) => [row.url, row]));
  const looping = new Set<string>();
  const loops: RedirectFinding[] = [];
  const settled = new Set<string>();

  const value = (urls: string[], redirects: number): FindingValue => ({
    length: redirects,
    hops: urls.slice(0, limit.REDIRECT_HOPS_KEPT).map((url, i) => ({
      url,
      status:
        byUrl.get(url)?.statusCode ??
        (i > 0 ? (byUrl.get(urls[i - 1]!)?.targetStatus ?? null) : null),
    })),
  });

  // In URL order, so that the same run always reads the same.
  const urls = [...byUrl.keys()].sort();
  for (const start of urls) {
    const path: string[] = [];
    const onPath = new Map<string, number>();
    let url: string | undefined = start;
    while (url !== undefined && !settled.has(url) && !onPath.has(url)) {
      onPath.set(url, path.length);
      path.push(url);
      const next: string = byUrl.get(url)!.redirectTo;
      url = byUrl.has(next) ? next : undefined;
    }
    if (url !== undefined && onPath.has(url)) {
      const cycle = path.slice(onPath.get(url)!);
      const first = cycle.indexOf([...cycle].sort()[0]!);
      const ordered = [...cycle.slice(first), ...cycle.slice(0, first)];
      for (const member of ordered) looping.add(member);
      loops.push({
        row: byUrl.get(ordered[0]!)!,
        value: value([...ordered, ordered[0]!], ordered.length),
      });
    }
    for (const seen of path) settled.add(seen);
  }

  const targets = new Set(rows.map((row) => row.redirectTo));
  const chains: RedirectFinding[] = [];
  for (const start of urls) {
    if (targets.has(start) || looping.has(start)) continue;
    const path = [start];
    const seen = new Set(path);
    let redirects = 0;
    for (;;) {
      const row = byUrl.get(path.at(-1)!);
      if (!row) break;
      redirects += 1;
      path.push(row.redirectTo);
      if (seen.has(row.redirectTo)) break;
      seen.add(row.redirectTo);
    }
    if (redirects >= limit.REDIRECT_CHAIN_HOPS) {
      chains.push({ row: byUrl.get(start)!, value: value(path, redirects) });
    }
  }
  return { chains, loops };
}

export type BrokenTarget = {
  url: string;
  status: number;
  anchor: string;
};

export const GRAPH_CHECKS = {
  "broken-internal-link": {
    severity: "critical" as const,
    rule: (row: { total: number; targets: BrokenTarget[] }): FindingValue => ({
      count: row.total,
      targets: row.targets.slice(0, limit.BROKEN_TARGETS_KEPT),
    }),
  },
  "redirect-chain": { severity: "warning" as const, rule: redirectPaths },
  "redirect-loop": { severity: "warning" as const, rule: redirectPaths },
  /** Several pages meant for the same keyword and place. */
  "target-shared-keyword": {
    severity: "warning" as const,
    rule: (row: {
      keyword: string;
      place: string | null;
      others: string[];
    }): FindingValue => ({ ...row }),
  },
  "orphan-page": {
    severity: "warning" as const,
    /** Only a complete run without excluded paths knows every link. */
    applies: (run: { isComplete: boolean; excludePaths: string[] }) =>
      run.isComplete && run.excludePaths.length === 0,
    rule: (row: { source: string }): FindingValue => ({ source: row.source }),
  },
};

/* ── The run as a whole ─────────────────────────────────────────────────── */

export type RunFacts = {
  stopReason: AuditStopReason | null;
  waitedMs: number;
  durationMs: number;
  pagesCrawled: number;
  /** URLs answered with a 429. */
  refused: number;
  frontierRemaining: number;
  maxPages: number;
  renderJavascript: boolean;
  renderedPages: number;
  renderCap: number;
  /** Tracked keywords no page is meant for, where pages have keywords. */
  keywordsWithoutPage?: string[];
};

export type RunCheck = {
  id: string;
  severity: AuditSeverity;
  rule: (run: RunFacts) => FindingValue | null;
};

export const RUN_CHECKS: RunCheck[] = [
  {
    id: "keyword-without-page",
    severity: "warning",
    rule: (run) => {
      const keywords = run.keywordsWithoutPage ?? [];
      return keywords.length > 0
        ? {
            count: keywords.length,
            keywords: keywords.slice(0, limit.UNASSIGNED_KEYWORDS_KEPT),
          }
        : null;
    },
  },
  {
    id: "crawl-rate-limited",
    severity: "warning",
    rule: (run) =>
      run.stopReason === "rate_limited"
        ? { refused: run.refused, waitedMs: run.waitedMs }
        : null,
  },
  {
    id: "crawl-time-limit",
    severity: "warning",
    rule: (run) =>
      run.stopReason === "time_limit"
        ? { durationMs: run.durationMs, pages: run.pagesCrawled }
        : null,
  },
  {
    id: "crawl-credits-exhausted",
    severity: "warning",
    rule: (run) =>
      run.renderJavascript && run.renderedPages >= run.renderCap
        ? { rendered: run.renderedPages, cap: run.renderCap }
        : null,
  },
  {
    id: "crawl-page-limit",
    severity: "warning",
    rule: (run) =>
      run.stopReason === "page_limit" && run.frontierRemaining > 0
        ? { maxPages: run.maxPages, remaining: run.frontierRemaining }
        : null,
  },
];

/* ── The catalogue ──────────────────────────────────────────────────────── */

export const AUDIT_CHECKS: {
  id: string;
  severity: AuditSeverity;
  scope: AuditCheckScope;
}[] = [
  ...PAGE_CHECKS.map(({ id, severity }) => ({
    id,
    severity,
    scope: "page" as const,
  })),
  ...GROUP_CHECKS.map(({ id, severity }) => ({
    id,
    severity,
    scope: "group" as const,
  })),
  ...Object.entries(GRAPH_CHECKS).map(([id, { severity }]) => ({
    id,
    severity,
    scope: "graph" as const,
  })),
  ...RUN_CHECKS.map(({ id, severity }) => ({
    id,
    severity,
    scope: "run" as const,
  })),
];

/** The checks a page that was not read in full cannot be held against. */
export const BODY_CHECKS = [...PAGE_CHECKS, ...GROUP_CHECKS]
  .filter((check) => check.needsBody)
  .map((check) => check.id);

export const WHOLE_DOCUMENT_CHECKS = [...PAGE_CHECKS, ...GROUP_CHECKS]
  .filter((check) => check.needsWholeDocument)
  .map((check) => check.id);

/** Every check that says something about single pages. */
export const PAGE_STATE_CHECKS = AUDIT_CHECKS.filter(
  (check) => check.scope !== "run",
).map((check) => check.id);

/** A page the run got an answer from; only those get a traffic light. */
export const wasReached = (page: PageFacts) =>
  page.statusCode !== null &&
  page.crawlResult !== "error_network" &&
  page.crawlResult !== "rate_limited";

/** The link and redirect checks that cannot say anything about this page. */
export function uncheckedGraphChecks(
  page: PageFacts,
  run: { isComplete: boolean; excludePaths: string[] },
): string[] {
  const { content } = traitsOf(page);
  const redirect = page.crawlResult === "redirected";
  return [
    ...(content && page.target ? [] : ["target-shared-keyword"]),
    ...(content ? [] : ["broken-internal-link"]),
    ...(redirect ? [] : ["redirect-chain", "redirect-loop"]),
    ...(content && GRAPH_CHECKS["orphan-page"].applies(run)
      ? []
      : ["orphan-page"]),
  ];
}
