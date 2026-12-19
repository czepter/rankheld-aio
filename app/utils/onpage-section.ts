/** What the OnPage overview shows, derived from its five requests. */
import type { CwvStatus } from "~/composables/useProjectData";
import type { PerformanceTrendPoint } from "~/utils/project-performance-chart";
import { shiftIsoDay } from "./iso-day";
import { onpageCardState, onpageKpis } from "./overview-kpis";
import type { DeltaTranslate } from "~~/shared/utils/rh-delta";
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

const pages = (value: number) =>
  `${count(value)} ${value === 1 ? "Seite" : "Seiten"}`;

export const NO_PAGES = "Keine Seiten erfasst.";

/* ── Problems ──────────────────────────────────────────────────────────── */

const status = (page: TechnicalPage) => page.statusCode ?? 0;

const hasCwvProblem = (page: TechnicalPage) =>
  page.cwvStatus === "poor" || page.cwvStatus === "needs-improvement";

const lacksSitemap = (page: TechnicalPage) =>
  !page.inSitemap && page.sitemapState !== "redirect-target-listed";

export const hasProblem = (page: TechnicalPage) =>
  status(page) >= 400 || hasCwvProblem(page) || lacksSitemap(page);

const PROBLEM_TYPES: Array<{
  key: string;
  label: string;
  /** HTTP types also say how many of them a sitemap still lists. */
  http?: boolean;
  matches: (page: TechnicalPage) => boolean;
}> = [
  {
    key: "notFound",
    label: "Seite nicht gefunden (404)",
    http: true,
    matches: (page) => status(page) === 404,
  },
  {
    key: "clientError",
    label: "Anderer Client-Fehler (4xx)",
    http: true,
    matches: (page) =>
      status(page) >= 400 && status(page) < 500 && status(page) !== 404,
  },
  {
    key: "serverError",
    label: "Server-Fehler (5xx)",
    http: true,
    matches: (page) => status(page) >= 500,
  },
  {
    key: "cwvPoor",
    label: "Core Web Vitals schlecht",
    matches: (page) => page.cwvStatus === "poor",
  },
  {
    key: "cwvNeedsImprovement",
    label: "Core Web Vitals verbesserungswürdig",
    matches: (page) => page.cwvStatus === "needs-improvement",
  },
  {
    key: "notInSitemap",
    label: "Nicht in einer Sitemap",
    matches: lacksSitemap,
  },
];

/** Query value for "any problem"; the other values are the type keys. */
export const ANY_PROBLEM = "any";

/** Filters the charts and notes link to; they are not problem rows. */
export const NOT_OK = "httpNot2xx";
export const HTTP_ERROR = "httpError";
export const CWV_PROBLEM = "cwv";
export const SITEMAP_NOT_OK = "sitemapNot2xx";

const answers2xx = (page: TechnicalPage) =>
  status(page) >= 200 && status(page) < 300;

const LINK_FILTERS = [
  {
    key: ANY_PROBLEM,
    label: "Mit Problem",
    matches: hasProblem,
  },
  {
    key: NOT_OK,
    label: "Ohne Status 200",
    matches: (page: TechnicalPage) => status(page) >= 300 && status(page) < 600,
  },
  {
    key: HTTP_ERROR,
    label: "HTTP-Fehler (4xx und 5xx)",
    matches: (page: TechnicalPage) => status(page) >= 400,
  },
  {
    key: CWV_PROBLEM,
    label: "Core Web Vitals nicht gut",
    matches: hasCwvProblem,
  },
  {
    key: SITEMAP_NOT_OK,
    label: "In Sitemap, nicht 2xx",
    matches: (page: TechnicalPage) => page.inSitemap && !answers2xx(page),
  },
  {
    key: "noindex",
    label: "noindex, mit Klicks",
    labelKey: "listPages.pages.filterNoindex",
    matches: (page: TechnicalPage) => page.noindexWithClicks === true,
  },
  {
    key: "canonicalElsewhere",
    label: "Canonical auf andere URL, mit Klicks",
    labelKey: "listPages.pages.filterCanonicalElsewhere",
    matches: (page: TechnicalPage) =>
      page.canonicalElsewhereWithClicks === true,
  },
];

/** What a `?problem=` value stands for, or null when it names nothing. */
export function problemFilter(value: unknown) {
  return (
    LINK_FILTERS.find((filter) => filter.key === value) ??
    PROBLEM_TYPES.find((type) => type.key === value) ??
    null
  );
}

/** The types that occur, largest first, each with its share of the largest. */
export function problemTypes(list: readonly TechnicalPage[]) {
  const found = PROBLEM_TYPES.map((type) => {
    const matching = list.filter(type.matches);
    const listed = matching.filter((page) => page.inSitemap).length;
    return {
      key: type.key,
      label: type.label,
      count: matching.length,
      secondary: type.http
        ? `${pages(matching.length)} · ${count(listed)} davon in einer Sitemap`
        : pages(matching.length),
    };
  })
    .filter((type) => type.count > 0)
    .sort((a, b) => b.count - a.count);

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

export const problemSubtitle = (list: readonly TechnicalPage[]) =>
  `${pages(problemPageCount(list))} betroffen`;

/* ── KPI strip ─────────────────────────────────────────────────────────── */

const ROLLUP_KPIS = [
  { key: "pagesLive", label: "Seiten live" },
  { key: "httpErrors", label: "HTTP-Fehler" },
  { key: "cwvGoodPct", label: "CWV gut" },
  { key: "sitemapCoveragePct", label: "Sitemap-Abdeckung" },
];

/** The four numbers of the rollup, or four dashes that say why. */
function rollupKpis(
  t: DeltaTranslate,
  state: SectionState,
  data: OnpageTrendResponse | null,
): SectionKpi[] {
  const without = (note: string) =>
    ROLLUP_KPIS.map(({ key, label }) => blankKpi(key, label, note));

  /* `onpageCardState` knows no loading state, so this comes first. */
  if (state !== "ready" || !data) {
    return without(stateText(state === "failed" ? "failed" : "loading"));
  }
  const card = onpageCardState(t, data, false);
  if (card.kpis.length === 0) return without(card.notice!);

  const summary = data.summary!;
  const listed = summary.sitemapCovered + summary.sitemapMissing;
  const extra: Record<string, Partial<SectionKpi>> = {
    pagesLive: {
      spark: dailySeries(data.trend, null, (point) => point.pagesLive ?? null),
    },
    httpErrors: { note: "4xx und 5xx" },
    /* The share says nothing without how many pages it rests on. */
    cwvGoodPct: {
      meter: summary.cwvGoodPct,
      note:
        summary.cwvGoodPct === null
          ? undefined
          : `${pages(summary.cwvMeasured)} gemessen`,
    },
    sitemapCoveragePct: {
      meter: summary.sitemapCoveragePct,
      note:
        listed > 0
          ? `${count(summary.sitemapCovered)} von ${count(listed)}`
          : undefined,
    },
  };
  return card.kpis.map((kpi) => ({ ...kpi, ...extra[kpi.key] }));
}

/* There is no history of problem pages, so this number has no change. */
function problemKpi(
  state: SectionState,
  list: readonly TechnicalPage[] | null,
): SectionKpi {
  const key = "problemPages";
  const label = "Seiten mit Problemen";

  if (state !== "ready" || !list) {
    return blankKpi(
      key,
      label,
      stateText(state === "failed" ? "failed" : "loading"),
    );
  }
  if (list.length === 0) return blankKpi(key, label, NO_PAGES);

  return {
    key,
    label,
    value: count(problemPageCount(list)),
    change: null,
    tone: "neutral",
    note: `von ${pages(list.length)}`,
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
  return [live!, problemKpi(input.pagesState, input.pages), ...rest];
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
  { key: "http3xx", color: "grey" as const, label: "Weiterleitung 3xx" },
  { key: "http4xx", color: "orange" as const, label: "Client-Fehler 4xx" },
  { key: "http5xx", color: "red" as const, label: "Server-Fehler 5xx" },
];

/**
 * One category per day from the first to the last rollup day. A day without a
 * rollup, also one that only has vitals, is a gap; three zeros are data.
 */
export function statusStack(trend: readonly PerformanceTrendPoint[]) {
  const drawn = trend
    .filter((point) => typeof point.http3xx === "number")
    .map((point) => ({
      date: point.date,
      values: [point.http3xx!, point.http4xx ?? 0, point.http5xx ?? 0],
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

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
          : `${formatAxisDay(date)}: keine Auswertung`,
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
  const known = trend
    .filter((point) => typeof point.cwvGoodPct === "number")
    .sort((a, b) => a.date.localeCompare(b.date));
  if (known.length === 0) return null;

  const byDate = new Map(known.map((p) => [p.date, p.cwvGoodPct!]));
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
      .map((point) => ({ date: point.date, value: point.cwvGoodPct! })),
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
function goodShare(good: number, measured: number) {
  if (measured === 0) return "—";
  const rounded = Math.round((good / measured) * 1000) / 10;
  const bounded =
    good < measured && rounded === 100
      ? 99.9
      : good > 0 && rounded === 0
        ? 0.1
        : rounded;
  return `${bounded.toLocaleString("de-DE")} % gut`;
}

/**
 * Each vital as it stands today: the shares from the pages' newest runs, p75
 * from the rollup summary. A page without a reading for a vital counts
 * nowhere. `rows` and `summary` are null while their request has no answer.
 */
export function cwvVitals(
  rows: readonly CwvRow[] | null,
  summary: OnpageTrendResponse["summary"],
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

export const SITEMAP_ROWS = 5;

const SITEMAP_STATUS = {
  error: { order: 0, chip: "Fehler", tone: "bad" },
  warn: { order: 1, chip: "Warnung", tone: "warn" },
  ok: { order: 2, chip: "Gelesen", tone: "ok" },
} as const;

/** The worst sitemaps first, five of them. */
export function sitemapRows(sitemaps: readonly SitemapItem[], domain: string) {
  return [...sitemaps]
    .sort(
      (a, b) =>
        SITEMAP_STATUS[a.status].order - SITEMAP_STATUS[b.status].order ||
        a.url.localeCompare(b.url),
    )
    .slice(0, SITEMAP_ROWS)
    .map((sitemap) => {
      const day = sitemap.lastRead ? formatShortDay(sitemap.lastRead) : null;
      /* A failed fetch has no URL count worth printing. */
      const parts =
        sitemap.status === "error"
          ? ["Abruf fehlgeschlagen", day && `zuletzt versucht am ${day}`]
          : [
              `${count(sitemap.discovered)} ${sitemap.discovered === 1 ? "URL" : "URLs"}`,
              day && `gelesen am ${day}`,
            ];

      return {
        cuid: sitemap.cuid,
        path: displayProjectRelativeUrl(sitemap.url, domain),
        secondary: parts.filter(Boolean).join(" · "),
        chip: SITEMAP_STATUS[sitemap.status].chip,
        tone: SITEMAP_STATUS[sitemap.status].tone,
      };
    });
}

export const sitemapSubtitle = (total: number) =>
  total > SITEMAP_ROWS ? `${SITEMAP_ROWS} von ${count(total)}` : undefined;
