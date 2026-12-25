/** What the OnPage overview shows, derived from its five requests. */
import type { CwvStatus } from "~/composables/useProjectData";
import type { PerformanceTrendPoint } from "~/utils/project-performance-chart";
import { shiftIsoDay } from "./iso-day";
import { onpageCardState, onpageKpis } from "./overview-kpis";
import type { DeltaTranslate } from "~~/shared/utils/rh-delta";
import {
  countOnpageProblems,
  ONPAGE_PROBLEM_MATCHERS,
  type ONPAGE_PROBLEM_TYPE_KEYS,
} from "~~/shared/utils/onpage-problems";
import {
  cwvDays,
  SITEMAP_ROWS,
  statusDays,
  worstSitemaps,
} from "~~/shared/utils/onpage-figures";
import { displayProjectRelativeUrl } from "./prototype-format";
import {
  dailySeries,
  formatAxisDay,
  formatShortDay,
  listDays,
} from "./rh-chart";
import {
  blankKpi,
  stateText,
  type SectionKpi,
  type SectionState,
} from "./section-state";

export type OnpageTrendResponse = {
  trend: PerformanceTrendPoint[];
  summary: {
    pagesLive: number;
    pagesPending: number;
    pagesUnreachable: number;
    http2xx: number;
    http3xx: number;
    http4xx: number;
    http5xx: number;
    httpUnknown: number;
    httpErrors: number;
    cwvGoodPct: number | null;
    cwvMeasured: number;
    lcpP75: number | null;
    inpP75: number | null;
    clsP75: number | null;
    sitemapCovered: number;
    sitemapMissing: number;
    sitemapOrphaned: number;
    sitemapCoveragePct: number | null;
  } | null;
  deltas: Record<string, number | null>;
  measuredOn: string | null;
};

export type TechnicalPage = {
  statusCode: number | null;
  cwvStatus: CwvStatus | null;
  inSitemap: boolean;
  /** A redirect whose target is listed needs no sitemap entry of its own. */
  sitemapState?: "listed" | "redirect-target-listed" | "missing";
  /** Set on pages that had clicks in the window "Maßnahmen" was computed on. */
  noindexWithClicks?: boolean;
  canonicalElsewhereWithClicks?: boolean;
};

export type CwvRow = {
  lcp: number | null;
  lcpStatus: CwvStatus | null;
  inp: number | null;
  inpStatus: CwvStatus | null;
  cls: number | null;
  clsStatus: CwvStatus | null;
};

export type SitemapItem = {
  cuid: string;
  url: string;
  discovered: number;
  lastRead?: string;
  status: "ok" | "warn" | "error";
};

const count = (value: number) => value.toLocaleString("de-DE");

const say = (t: DeltaTranslate, key: string, named = {}, plural?: number) =>
  t(`onpageOverview.${key}`, named, plural);

const pages = (t: DeltaTranslate, value: number) =>
  say(t, "pageCount", { n: count(value) }, value);

/* ── Problems ──────────────────────────────────────────────────────────── */

const matchers = ONPAGE_PROBLEM_MATCHERS;

const hasCwvProblem = (page: TechnicalPage) =>
  matchers.cwvPoor(page) || matchers.cwvNeedsImprovement(page);

export const hasProblem = (page: TechnicalPage) =>
  matchers.httpError(page) ||
  hasCwvProblem(page) ||
  matchers.notInSitemap(page);

const PROBLEM_TYPES: Array<{
  key: (typeof ONPAGE_PROBLEM_TYPE_KEYS)[number];
  labelKey: string;
  /** HTTP types also say how many of them a sitemap still lists. */
  http?: boolean;
}> = [
  { key: "notFound", labelKey: "onpageOverview.problem.notFound", http: true },
  {
    key: "clientError",
    labelKey: "onpageOverview.problem.clientError",
    http: true,
  },
  {
    key: "serverError",
    labelKey: "onpageOverview.problem.serverError",
    http: true,
  },
  { key: "cwvPoor", labelKey: "onpageOverview.problem.cwvPoor" },
  {
    key: "cwvNeedsImprovement",
    labelKey: "onpageOverview.problem.cwvNeedsImprovement",
  },
  { key: "notInSitemap", labelKey: "onpageOverview.problem.notInSitemap" },
];

/** Query value for "any problem"; the other values are the type keys. */
export const ANY_PROBLEM = "any";

/** Filters the charts and notes link to; they are not problem rows. */
export const NOT_OK = "httpNot2xx";
export const HTTP_ERROR = "httpError";
export const CWV_PROBLEM = "cwv";
export const SITEMAP_NOT_OK = "sitemapNot2xx";

const LINK_FILTERS = [
  {
    key: ANY_PROBLEM,
    labelKey: "onpageOverview.problem.any",
    matches: hasProblem,
  },
  {
    key: NOT_OK,
    labelKey: "onpageOverview.problem.httpNot2xx",
    matches: matchers.httpNot2xx,
  },
  {
    key: HTTP_ERROR,
    labelKey: "onpageOverview.problem.httpError",
    matches: matchers.httpError,
  },
  {
    key: CWV_PROBLEM,
    labelKey: "onpageOverview.problem.cwv",
    matches: hasCwvProblem,
  },
  {
    key: SITEMAP_NOT_OK,
    labelKey: "onpageOverview.problem.sitemapNot2xx",
    matches: matchers.sitemapNot2xx,
  },
  {
    key: "noindex",
    labelKey: "listPages.pages.filterNoindex",
    matches: (page: TechnicalPage) => page.noindexWithClicks === true,
  },
  {
    key: "canonicalElsewhere",
    labelKey: "listPages.pages.filterCanonicalElsewhere",
    matches: (page: TechnicalPage) =>
      page.canonicalElsewhereWithClicks === true,
  },
];

/** What a `?problem=` value stands for, or null when it names nothing. */
export function problemFilter(value: unknown) {
  const link = LINK_FILTERS.find((filter) => filter.key === value);
  if (link) return link;
  const type = PROBLEM_TYPES.find((entry) => entry.key === value);
  return type ? { ...type, matches: matchers[type.key] } : null;
}

/** The types that occur, largest first, each with its share of the largest. */
export function problemTypes(
  list: readonly TechnicalPage[],
  t: DeltaTranslate,
) {
  const found = countOnpageProblems(list).map(({ key, pages: matching }) => {
    const type = PROBLEM_TYPES.find((entry) => entry.key === key)!;
    const listed = matching.filter((page) => page.inSitemap).length;
    return {
      key,
      label: t(type.labelKey, {}),
      count: matching.length,
      secondary: type.http
        ? `${pages(t, matching.length)} · ${say(t, "inSitemap", { n: count(listed) })}`
        : pages(t, matching.length),
    };
  });

  const largest = found[0]?.count ?? 0;
  return found.map((type) => ({
    ...type,
    value: count(type.count),
    pct: (type.count / largest) * 100,
  }));
}

/** Distinct pages with at least one problem. */
export const problemPageCount = (list: readonly TechnicalPage[]) =>
  list.filter(hasProblem).length;

export const problemSubtitle = (
  list: readonly TechnicalPage[],
  t: DeltaTranslate,
) => say(t, "affected", { pages: pages(t, problemPageCount(list)) });

/* ── KPI strip ─────────────────────────────────────────────────────────── */

const ROLLUP_KPIS = [
  { key: "pagesLive", labelKey: "overview.onpage.pagesLive" },
  { key: "httpErrors", labelKey: "overview.onpage.httpErrors" },
  { key: "cwvGoodPct", labelKey: "overview.onpage.cwvGood" },
  { key: "sitemapCoveragePct", labelKey: "overview.onpage.sitemapCoverage" },
];

/** The four numbers of the rollup, or four dashes that say why. */
function rollupKpis(
  t: DeltaTranslate,
  state: SectionState,
  data: OnpageTrendResponse | null,
): SectionKpi[] {
  const without = (note: string) =>
    ROLLUP_KPIS.map(({ key, labelKey }) =>
      blankKpi(key, t(labelKey, {}), note),
    );

  /* `onpageCardState` knows no loading state, so this comes first. */
  if (state !== "ready" || !data) {
    return without(
      stateText(state === "failed" ? "failed" : "loading", (k) => t(k, {})),
    );
  }
  const card = onpageCardState(t, data, false);
  if (card.kpis.length === 0) return without(card.notice!);

  const summary = data.summary!;
  const listed = summary.sitemapCovered + summary.sitemapMissing;
  const extra: Record<string, Partial<SectionKpi>> = {
    pagesLive: {
      spark: dailySeries(data.trend, null, (point) => point.pagesLive ?? null),
    },
    httpErrors: { note: say(t, "errorClasses") },
    /* The share says nothing without how many pages it rests on. */
    cwvGoodPct: {
      meter: summary.cwvGoodPct,
      note:
        summary.cwvGoodPct === null
          ? undefined
          : say(t, "measured", { pages: pages(t, summary.cwvMeasured) }),
    },
    sitemapCoveragePct: {
      meter: summary.sitemapCoveragePct,
      note:
        listed > 0
          ? say(t, "of", {
              shown: count(summary.sitemapCovered),
              total: count(listed),
            })
          : undefined,
    },
  };
  return card.kpis.map((kpi) => ({ ...kpi, ...extra[kpi.key] }));
}

/* There is no history of problem pages, so this number has no change. */
function problemKpi(
  t: DeltaTranslate,
  state: SectionState,
  list: readonly TechnicalPage[] | null,
): SectionKpi {
  const key = "problemPages";
  const label = say(t, "problemPages");

  if (state !== "ready" || !list) {
    return blankKpi(
      key,
      label,
      stateText(state === "failed" ? "failed" : "loading", (k) => t(k, {})),
    );
  }
  if (list.length === 0) {
    return blankKpi(key, label, t("overview.onpage.noPages", {}));
  }

  return {
    key,
    label,
    value: count(problemPageCount(list)),
    change: null,
    tone: "neutral",
    note: say(t, "ofPages", { pages: pages(t, list.length) }),
  };
}

export function onpageStrip(input: {
  t: DeltaTranslate;
  trendState: SectionState;
  trend: OnpageTrendResponse | null;
  pagesState: SectionState;
  pages: readonly TechnicalPage[] | null;
}): SectionKpi[] {
  const [live, ...rest] = rollupKpis(input.t, input.trendState, input.trend);
  return [live!, problemKpi(input.t, input.pagesState, input.pages), ...rest];
}

/** Whether the rollup's numbers describe any page at all. */
export const knowsOnpagePages = (
  t: DeltaTranslate,
  data: OnpageTrendResponse | null,
) => data !== null && onpageKpis(t, data).length > 0;

/** The server looks back 90 days at most, whatever the window asks for. */
export const exceedsRollupLookback = (window: {
  startDate: string;
  endDate: string;
}) => window.startDate < shiftIsoDay(window.endDate, -90);

/* ── Pages without status 200 ──────────────────────────────────────────── */

export const STATUS_SERIES = [
  {
    key: "http3xx",
    color: "grey" as const,
    labelKey: "onpageOverview.series.http3xx",
  },
  {
    key: "http4xx",
    color: "orange" as const,
    labelKey: "onpageOverview.series.http4xx",
  },
  {
    key: "http5xx",
    color: "red" as const,
    labelKey: "onpageOverview.series.http5xx",
  },
];

/**
 * One category per day from the first to the last rollup day. A day without a
 * rollup, also one that only has vitals, is a gap; three zeros are data.
 */
export function statusStack(
  trend: readonly PerformanceTrendPoint[],
  t: DeltaTranslate,
) {
  const drawn = statusDays(trend).map((day) => ({
    date: day.date,
    values: [day.http3xx, day.http4xx, day.http5xx],
  }));

  const byDate = new Map(drawn.map((day) => [day.date, day.values]));
  const days = drawn.length ? listDays(drawn[0]!.date, drawn.at(-1)!.date) : [];

  return {
    categories: days.map((date) => {
      const values = byDate.get(date) ?? null;
      return {
        key: date,
        label: formatShortDay(date),
        text: values
          ? `${formatAxisDay(date)}: ${values
              .map(
                (value, index) =>
                  `${count(value)} ${["3xx", "4xx", "5xx"][index]}`,
              )
              .join(", ")}`
          : say(t, "notEvaluated", { day: formatAxisDay(date) }),
        values,
      };
    }),
    /** The newest drawn day, which the legend counts. */
    latest: drawn.at(-1) ?? null,
    rows: [...drawn].reverse(),
  };
}

/* ── Core Web Vitals ───────────────────────────────────────────────────── */

/** The share of pages with good vitals, from the first to the last known day. */
export function cwvGoodLine(trend: readonly PerformanceTrendPoint[]) {
  const known = cwvDays(trend);
  if (known.length === 0) return null;

  const byDate = new Map(known.map((p) => [p.date, p.goodPct]));
  const startDate = known[0]!.date;
  const endDate = known.at(-1)!.date;

  return {
    startDate,
    endDate,
    points: listDays(startDate, endDate).map((date) => ({
      date,
      value: byDate.get(date) ?? null,
    })),
    rows: [...known]
      .reverse()
      .map((point) => ({ date: point.date, value: point.goodPct })),
  };
}

const decimal = (value: number, digits: number) =>
  value.toLocaleString("de-DE", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

const VITALS = [
  {
    name: "LCP",
    status: "lcpStatus",
    digits: 1,
    unit: " s",
    target: "≤ 2,5 s",
  },
  {
    name: "INP",
    status: "inpStatus",
    digits: 0,
    unit: " ms",
    target: "≤ 200 ms",
  },
  { name: "CLS", status: "clsStatus", digits: 2, unit: "", target: "≤ 0,1" },
] as const;

/** At most one decimal; only all or nothing read as 100 or 0 percent. */
function goodShare(t: DeltaTranslate, good: number, measured: number) {
  if (measured === 0) return "—";
  const rounded = Math.round((good / measured) * 1000) / 10;
  const bounded =
    good < measured && rounded === 100
      ? 99.9
      : good > 0 && rounded === 0
        ? 0.1
        : rounded;
  return say(t, "goodShare", { n: bounded.toLocaleString("de-DE") });
}

/**
 * Each vital as it stands today: the shares from the pages' newest runs, p75
 * from the rollup summary. A page without a reading for a vital counts
 * nowhere. `rows` and `summary` are null while their request has no answer.
 */
export function cwvVitals(
  rows: readonly CwvRow[] | null,
  summary: OnpageTrendResponse["summary"],
  t: DeltaTranslate,
) {
  return VITALS.map((vital) => {
    const statuses = (rows ?? []).flatMap((row) => row[vital.status] ?? []);
    /* Without a single reading the three counts are unknown, not zero. */
    const of = (wanted: CwvStatus) =>
      statuses.length === 0
        ? "—"
        : count(statuses.filter((entry) => entry === wanted).length);
    const key = `${vital.name.toLowerCase()}P75` as
      "lcpP75" | "inpP75" | "clsP75";
    const p75 = summary?.[key] ?? null;

    return {
      name: vital.name,
      target: vital.target,
      measured: statuses.length > 0,
      share: goodShare(
        t,
        statuses.filter((entry) => entry === "good").length,
        statuses.length,
      ),
      good: of("good"),
      needsImprovement: of("needs-improvement"),
      poor: of("poor"),
      p75: p75 === null ? "—" : `${decimal(p75, vital.digits)}${vital.unit}`,
    };
  });
}

/* ── Sitemaps ──────────────────────────────────────────────────────────── */

export { SITEMAP_ROWS };

const SITEMAP_STATUS = {
  error: { chip: "error", tone: "bad" },
  warn: { chip: "warn", tone: "warn" },
  ok: { chip: "ok", tone: "ok" },
} as const;

/** The worst sitemaps first, five of them. */
export function sitemapRows(
  sitemaps: readonly SitemapItem[],
  domain: string,
  t: DeltaTranslate,
) {
  return worstSitemaps(sitemaps).map((sitemap) => {
    const day = sitemap.lastRead ? formatShortDay(sitemap.lastRead) : null;
    /* A failed fetch has no URL count worth printing. */
    const parts =
      sitemap.status === "error"
        ? [say(t, "fetchFailed"), day && say(t, "lastTried", { day })]
        : [
            say(
              t,
              "urlCount",
              { n: count(sitemap.discovered) },
              sitemap.discovered,
            ),
            day && say(t, "readOn", { day }),
          ];

    return {
      cuid: sitemap.cuid,
      path: displayProjectRelativeUrl(sitemap.url, domain),
      secondary: parts.filter(Boolean).join(" · "),
      chip: say(t, `sitemapStatus.${SITEMAP_STATUS[sitemap.status].chip}`),
      tone: SITEMAP_STATUS[sitemap.status].tone,
    };
  });
}

export const sitemapSubtitle = (total: number, t: DeltaTranslate) =>
  total > SITEMAP_ROWS
    ? say(t, "of", { shown: SITEMAP_ROWS, total: count(total) })
    : undefined;
