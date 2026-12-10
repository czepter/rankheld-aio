import type {
  CwvMetricStatus,
  RecommendationCard,
  RecommendationEffectSide,
  RecommendationNextCheck,
  RecommendationRule,
  RecommendationRuleKey,
  RecommendationStep,
  RecommendationStepKey,
  RecommendationVerdict,
} from "~~/shared/types/recommendations";
import type { RhChipTone } from "~/utils/rh-types";

/* Days the effect is measured over; the server caps `daysMeasured` the same. */
export const EFFECT_DAYS = 28;

type Params = Record<string, string | number>;

/* ── Progress ───────────────────────────────────────────────────────────── */

export function cardProgress(card: Pick<RecommendationCard, "steps">) {
  const total = card.steps.length;
  const done = card.steps.filter((step) => step.status === "done").length;
  return {
    done,
    total,
    pct: total === 0 ? 0 : Math.round((done / total) * 100),
  };
}

/* ── Card summary line ──────────────────────────────────────────────────── */

export type CardSummary = {
  /** Which sentence describes the candidate queries, with its values. */
  queries:
    | { key: "none" }
    | { key: "single"; params: { query: string; position: number } }
    | { key: "range"; params: { count: number; min: number; max: number } };
  /** Open steps, as the short problem they name. At most `limit`. */
  problems: RecommendationStepKey[];
};

export function cardSummary(card: RecommendationCard, limit = 3): CardSummary {
  const queries = card.signals.gsc.queries;
  const positions = queries.map((query) => query.position);

  let summary: CardSummary["queries"] = { key: "none" };
  if (queries.length === 1) {
    summary = {
      key: "single",
      params: { query: queries[0]!.query, position: queries[0]!.position },
    };
  } else if (queries.length > 1) {
    summary = {
      key: "range",
      params: {
        count: queries.length,
        min: Math.floor(Math.min(...positions)),
        max: Math.ceil(Math.max(...positions)),
      },
    };
  }

  return {
    queries: summary,
    problems: card.steps
      .filter((step) => step.status === "open")
      .slice(0, limit)
      .map((step) => step.key),
  };
}

/* ── Possible clicks ────────────────────────────────────────────────────── */

/** Whole clicks as shown; anything below one is "< 1". */
export const possibleClicksLabel = (clicks: number, locale: string) =>
  clicks < 1
    ? "< 1"
    : new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(
        Math.round(clicks),
      );

/* ── Steps ──────────────────────────────────────────────────────────────── */

/**
 * The values a step text interpolates. What the signals already carry is read
 * from there, so the texts do not depend on the server repeating it in
 * `params`; `params` win where both exist.
 */
export function stepParams(
  step: RecommendationStep,
  card: RecommendationCard,
  locale: string,
): Params {
  const { gsc, serp, audit, cwv } = card.signals;
  const number = (value: number, digits = 0) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(
      value,
    );
  const base: Params = {};
  const topQuery = gsc.queries[0]?.query;

  if (serp.keyword) base.keyword = serp.keyword;
  if (topQuery) base.query = topQuery;
  if (audit.status === "ok") {
    if (audit.titleLength !== null) base.length = audit.titleLength;
    base.links = audit.inboundLinks;
    base.median = number(audit.siteMedianInboundLinks, 1);
    if (audit.wordCount !== null) base.words = number(audit.wordCount);
  }
  if (cwv.status === "ok") {
    const metric = {
      "fix-lcp": cwv.lcp,
      "fix-inp": cwv.inp,
      "fix-cls": cwv.cls,
    }[step.key as "fix-lcp" | "fix-inp" | "fix-cls"];
    if (metric) {
      base.value =
        step.key === "fix-lcp"
          ? number(metric.value, 1)
          : step.key === "fix-cls"
            ? number(metric.value, 2)
            : number(metric.value);
    }
  }

  // Server numbers arrive raw; show them in the reader's locale. The CWV
  // value above already carries the metric's own precision, so it wins.
  const fromServer: Params = {};
  for (const [key, value] of Object.entries(step.params)) {
    fromServer[key] = typeof value === "number" ? number(value) : value;
  }
  const merged = { ...base, ...fromServer };
  if (base.value !== undefined) merged.value = base.value;
  return merged;
}

/**
 * Three steps read differently without one of their values: the alt-text
 * count, the current title and the word count. Their texts have a bare
 * variant for that case; `params` are the ones from `stepParams`.
 */
export function stepVariant(key: RecommendationStepKey, params: Params) {
  return {
    title:
      key === "add-alt-texts" && params.count === undefined
        ? "titleBare"
        : "title",
    detail:
      (key === "query-in-title" && params.title === undefined) ||
      (key === "expand-content" && params.words === undefined)
        ? "detailBare"
        : "detail",
  };
}

export const nextCheckKey = (check: RecommendationNextCheck | null) =>
  check ? `${check.kind}${check.date ? "Dated" : ""}` : null;

/* ── Dates ──────────────────────────────────────────────────────────────── */

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** "06.12." for a date or timestamp; date-only values stay on their day. */
export function formatDayMonth(iso: string, locale: string) {
  const dayOnly = DAY_ONLY.test(iso);
  return new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "2-digit",
    timeZone: dayOnly ? "UTC" : "Europe/Berlin",
  }).format(new Date(iso));
}

/** "10.12., 06:50" in the project's time zone. */
export function formatDayMonthTime(iso: string, locale: string) {
  return new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Berlin",
  }).format(new Date(iso));
}

/** Path and query of a page URL; the input is returned when it is no URL. */
export function pagePath(url: string) {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}` || "/";
  } catch {
    return url;
  }
}

/* ── Rules ──────────────────────────────────────────────────────────────── */

/** Which `params` each rule sentence interpolates. */
export const RULE_PARAMS: Record<RecommendationRuleKey, string[]> = {
  "fix-http-errors": ["url", "clicks"],
  "fix-noindex-with-traffic": ["url", "clicks"],
  "fix-canonical-elsewhere": ["url", "clicks"],
  "fix-left-top-10": ["keyword", "from", "to"],
  "fix-audit-critical": ["date"],
  "tidy-sitemap-missing": ["url"],
  "tidy-queries-without-target": ["query"],
  "tidy-untracked-top-queries": ["query", "clicks"],
};

/**
 * The sentence is shown only when the server sent every value it needs; a
 * sentence with a hole in it is worse than none.
 */
export function ruleHasSentence(rule: RecommendationRule) {
  return RULE_PARAMS[rule.key].every((name) => rule.params[name] !== undefined);
}

/** Values for the sentence: URLs as paths, dates short, numbers localised. */
export function ruleParams(rule: RecommendationRule, locale: string): Params {
  const out: Params = {};
  for (const [name, value] of Object.entries(rule.params)) {
    if (name === "url" && typeof value === "string")
      out[name] = pagePath(value);
    else if (name === "date" && typeof value === "string")
      out[name] = formatDayMonth(value, locale);
    else if (typeof value === "number")
      out[name] = new Intl.NumberFormat(locale).format(value);
    else out[name] = value;
  }
  return out;
}

/* ── Effect ─────────────────────────────────────────────────────────────── */

export const effectProgressPct = (daysMeasured: number) =>
  Math.min(100, Math.max(0, Math.round((daysMeasured / EFFECT_DAYS) * 100)));

export function effectDirection(
  before: RecommendationEffectSide,
  after: RecommendationEffectSide,
) {
  return {
    clicks:
      after.clicks > before.clicks
        ? "up"
        : after.clicks < before.clicks
          ? "down"
          : "flat",
    /* Lower position number is better. */
    position:
      before.position === null || after.position === null
        ? "flat"
        : after.position < before.position
          ? "up"
          : after.position > before.position
            ? "down"
            : "flat",
  } as const;
}

export const verdictTone = (verdict: RecommendationVerdict) =>
  verdict === "worked" ? "good" : verdict === "worse" ? "bad" : "neutral";

/* ── Core Web Vitals ────────────────────────────────────────────────────── */

export const CWV_TONE: Record<CwvMetricStatus, RhChipTone> = {
  good: "ok",
  "needs-improvement": "warn",
  poor: "bad",
};
