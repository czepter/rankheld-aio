/* The rows of the four detail sections: Worthäufigkeit, Lighthouse,
   Vertrauenssignale and Links. Pure; the components only draw them. */
import type {
  PageComparisonDto,
  PageComparisonPageDto,
  PageComparisonSignals,
  TermRowDto,
} from "~~/shared/types/page-comparison";

import { formatCount, formatTimestampDay } from "./detail-format";
import { formatBytes, formatSeconds } from "./lighthouse";
import {
  formatCls,
  formatMs,
  formatReviews,
  formatTtfb,
} from "./page-comparison-format";
import {
  lighthouseLight,
  type LighthouseMetric,
} from "./page-comparison-lighthouse";
import {
  barCell,
  lightCell,
  naCell,
  textCell,
  yesNoCell,
  type Cell,
  type CompareRow,
} from "./page-comparison-rows";
import { cellTone } from "./page-comparison-standing-view";

type Translate = (
  key: string,
  named?: Record<string, unknown>,
  plural?: number,
) => string;

const P = "pageComparison.";

/** One cell per page; a page that was not read gets a dash. */
function perPage(
  cmp: PageComparisonDto,
  make: (page: PageComparisonPageDto) => Cell | null,
): Cell[] {
  return cmp.pages.map((page) => make(page) ?? naCell(page.slot));
}

const withSignals =
  (
    read: (signals: PageComparisonSignals, page: PageComparisonPageDto) => Cell,
  ) =>
  (page: PageComparisonPageDto) =>
    page.signals ? read(page.signals, page) : null;

/* ---- Lighthouse ---- */

/** "Labor · Median aus 3 Läufen"; null when no page has a lab run. */
export function lighthouseHint(cmp: PageComparisonDto, t: Translate) {
  const runs = cmp.pages.find((page) => page.lighthouse)?.lighthouse
    ?.runsRequested;
  return runs === undefined
    ? null
    : t(`${P}lighthouse.hint`, { n: runs }, runs);
}

type LabRow = {
  key: string;
  label: string;
  metric: LighthouseMetric;
  sub?: string;
  value: (
    median: NonNullable<
      NonNullable<PageComparisonPageDto["lighthouse"]>["median"]
    >,
  ) => number | null;
  format: (value: number, locale?: string) => string;
  /** Rows without a dot are drawn as plain text. */
  light: boolean;
  /** For the light: the figure in the unit its limits are told in. */
  lightValue?: (value: number) => number;
};

const score = (value: number) => String(Math.round(value));

export function buildLighthouseRows(
  cmp: PageComparisonDto,
  t: Translate,
  locale = "de",
): CompareRow[] {
  const L = `${P}lighthouse.`;
  const rows: LabRow[] = [
    {
      key: "lighthousePerformance",
      label: t(`${L}performance`),
      metric: "performance",
      value: (m) => m.performance,
      format: score,
      light: true,
    },
    {
      key: "lcp",
      label: t(`${L}lcp`),
      sub: t(`${L}lcpSub`),
      metric: "lcp",
      value: (m) => m.lcpSeconds,
      format: formatSeconds,
      light: true,
    },
    {
      key: "cls",
      label: t(`${L}cls`),
      sub: t(`${L}clsSub`),
      metric: "cls",
      value: (m) => m.cls,
      format: formatCls,
      light: true,
    },
    {
      key: "tbt",
      label: t(`${L}tbt`),
      sub: t(`${L}tbtSub`),
      metric: "tbt",
      value: (m) => m.tbtMs,
      format: formatMs,
      light: true,
    },
    {
      key: "ttfb",
      label: t(`${L}ttfb`),
      sub: t(`${L}ttfbSub`),
      metric: "ttfb",
      value: (m) => m.ttfbMs,
      format: formatTtfb,
      light: false,
    },
    {
      key: "totalByteWeight",
      label: t(`${L}size`),
      metric: "totalByteWeight",
      value: (m) => m.totalByteWeight,
      format: formatBytes,
      light: false,
    },
    {
      key: "requestCount",
      label: t(`${L}requests`),
      metric: "requestCount",
      value: (m) => m.requestCount,
      format: (v, l) => formatCount(v, l),
      light: false,
    },
    {
      key: "lighthouseAccessibility",
      label: t(`${L}accessibility`),
      metric: "accessibility",
      value: (m) => m.accessibility,
      format: score,
      light: true,
    },
    {
      key: "lighthouseBestPractices",
      label: t(`${L}bestPractices`),
      metric: "bestPractices",
      value: (m) => m.bestPractices,
      format: score,
      light: true,
    },
    {
      key: "lighthouseSeo",
      label: t(`${L}seo`),
      metric: "seo",
      value: (m) => m.seo,
      format: score,
      light: true,
    },
  ];
  return rows.map((row) => ({
    key: row.key,
    label: row.label,
    sub: row.sub,
    cells: perPage(cmp, (page) => {
      const median = page.lighthouse?.median;
      if (!median) return null;
      const value = row.value(median);
      if (value === null) return null;
      const tone = cellTone({ cmp, key: row.key, slot: page.slot });
      const text = row.format(value, locale);
      return row.light
        ? lightCell(page.slot, lighthouseLight(row.metric, value), text, tone)
        : textCell(page.slot, text, tone);
    }),
  }));
}

/* ---- Trust ---- */

const yesNo = (t: Translate, yes: boolean) => t(yes ? `${P}yes` : `${P}no`);

export function buildTrustRows(
  cmp: PageComparisonDto,
  t: Translate,
  locale = "de",
): CompareRow[] {
  const T = `${P}trust.`;
  const tone = (key: string, slot: number) => cellTone({ cmp, key, slot });
  const flag = (
    key: string,
    label: string,
    read: (s: PageComparisonSignals["trust"]) => boolean,
  ): CompareRow => ({
    key,
    label,
    cells: perPage(
      cmp,
      withSignals((signals, page) => {
        const yes = read(signals.trust);
        return yesNoCell(page.slot, yes, yesNo(t, yes), tone(key, page.slot));
      }),
    ),
  });

  const date = (trust: PageComparisonSignals["trust"]) =>
    trust.dateModified
      ? t(`${T}updated`, {
          date: formatTimestampDay(trust.dateModified, locale),
        })
      : trust.datePublished
        ? t(`${T}published`, {
            date: formatTimestampDay(trust.datePublished, locale),
          })
        : null;

  return [
    {
      key: "authorNamed",
      label: t(`${T}author`),
      cells: perPage(
        cmp,
        withSignals((signals, page) => {
          const name = signals.trust.authorName;
          return yesNoCell(
            page.slot,
            name !== "",
            name || t(`${P}no`),
            tone("authorNamed", page.slot),
          );
        }),
      ),
    },
    flag(
      "authorPageLinked",
      t(`${T}authorPage`),
      (trust) => trust.authorPageLinked,
    ),
    {
      key: "hasDate",
      label: t(`${T}date`),
      cells: perPage(
        cmp,
        withSignals((signals, page) => {
          const text = date(signals.trust);
          const rowTone = tone("hasDate", page.slot);
          return text === null
            ? yesNoCell(page.slot, false, t(`${P}none.neutral`), rowTone)
            : textCell(page.slot, text, rowTone);
        }),
      ),
    },
    flag("aboutLinked", t(`${T}about`), (trust) => trust.aboutLinked),
    flag(
      "imprintLinked",
      t(`${T}imprintContact`),
      (trust) => trust.imprintLinked && trust.contactLinked,
    ),
    {
      key: "reviewsCount",
      label: t(`${T}reviews`),
      cells: perPage(
        cmp,
        withSignals((signals, page) => {
          const text = formatReviews(signals.trust.reviews, locale);
          const rowTone = tone("reviewsCount", page.slot);
          return text === null
            ? yesNoCell(page.slot, false, t(`${P}none.feminine`), rowTone)
            : textCell(page.slot, text, rowTone);
        }),
      ),
    },
    {
      key: "structuredData",
      label: t(`${T}structured`),
      rowKind: "txt",
      cells: perPage(
        cmp,
        withSignals((signals, page) => {
          const types = signals.trust.structuredDataTypes;
          return textCell(page.slot, types.length > 0 ? types.join(", ") : "–");
        }),
      ),
    },
    {
      key: "externalSources",
      label: t(`${T}sources`),
      cells: perPage(
        cmp,
        withSignals((signals, page) =>
          textCell(
            page.slot,
            formatCount(signals.trust.externalSources, locale),
            tone("externalSources", page.slot),
          ),
        ),
      ),
    },
  ];
}

/* ---- Links ---- */

/** True once any page has a backlink read. */
export const hasBacklinkRead = (cmp: PageComparisonDto) =>
  cmp.pages.some((page) => page.backlinks !== null);

/** The newest read, as an ISO time; null before the first one. */
export function backlinksFetchedAt(cmp: PageComparisonDto): string | null {
  let newest: string | null = null;
  for (const page of cmp.pages) {
    const at = page.backlinks?.fetchedAt;
    if (at && (newest === null || at > newest)) newest = at;
  }
  return newest;
}

export function buildLinksRows(
  cmp: PageComparisonDto,
  t: Translate,
  locale = "de",
): CompareRow[] {
  const L = `${P}links.`;
  const count = (
    key: string,
    label: string,
    read: (s: PageComparisonSignals["links"]) => number,
  ): CompareRow => ({
    key,
    label,
    cells: perPage(
      cmp,
      withSignals((signals, page) =>
        textCell(
          page.slot,
          formatCount(read(signals.links), locale),
          cellTone({ cmp, key, slot: page.slot }),
        ),
      ),
    ),
  });
  const backlink = (
    key: "referringDomains" | "backlinks",
    label: string,
  ): CompareRow => ({
    key,
    label,
    cells: perPage(cmp, (page) => {
      const read = page.backlinks;
      if (!read || !read.found) return null;
      const value =
        key === "backlinks" ? read.backlinks : read.referringDomains;
      return value === null
        ? null
        : textCell(
            page.slot,
            formatCount(value, locale),
            cellTone({ cmp, key, slot: page.slot }),
          );
    }),
  });
  const rows = [
    count("internalLinks", t(`${L}internal`), (links) => links.internal),
    count("externalLinks", t(`${L}external`), (links) => links.external),
  ];
  return hasBacklinkRead(cmp)
    ? [
        ...rows,
        backlink("referringDomains", t(`${L}domains`)),
        backlink("backlinks", t(`${L}backlinks`)),
      ]
    : [...rows, backlink("referringDomains", t(`${L}domains`))];
}

/* ---- Terms ---- */

export type TermMode = "words" | "pairs";
export type TermUnit = "count" | "per1000";
export type TermFilter = "all" | "missing";

export const TERM_ROWS_SHOWN = 12;

export type TermRows = {
  rows: CompareRow[];
  /** Rows on screen. */
  shown: number;
  /** All terms of the mode, filtered or not. */
  total: number;
  /** More rows exist: hidden ones, or ones not loaded yet. */
  hasMore: boolean;
};

export function buildTermRows(
  cmp: PageComparisonDto,
  options: {
    mode: TermMode;
    unit: TermUnit;
    filter: TermFilter;
    expanded: boolean;
  },
): TermRows {
  const { mode, unit, filter, expanded } = options;
  const loaded: TermRowDto[] = cmp.derived.terms[mode];
  const total = cmp.derived.terms.totalTerms[mode];
  const matching =
    filter === "missing" ? loaded.filter((row) => row.missingForOwn) : loaded;
  const visible = expanded ? matching : matching.slice(0, TERM_ROWS_SHOWN);

  const valueOf = (row: TermRowDto, index: number) =>
    unit === "per1000" ? row.per1000[index] : row.counts[index];
  const peak = Math.max(
    1,
    ...visible.flatMap((row) =>
      cmp.pages.map((_, index) => valueOf(row, index) ?? 0),
    ),
  );
  const cutoff = (index: number) => {
    const terms = cmp.pages[index]?.signals?.terms;
    return mode === "words" ? terms?.wordsCutoff : terms?.pairsCutoff;
  };

  const rows = visible.map<CompareRow>((row) => ({
    key: `term:${row.term}`,
    label: row.term,
    rowKind: "bar",
    cells: cmp.pages.map((page, index) => {
      const count = row.counts[index];
      if (count === null || count === undefined) return naCell(page.slot);
      const own = page.slot === 0;
      const tone = { best: false, bad: own && row.missingForOwn };
      if (row.belowCutoff[index]) {
        return textCell(
          page.slot,
          unit === "count" ? `< ${cutoff(index) ?? 2}` : "–",
          tone,
        );
      }
      const value = valueOf(row, index) ?? 0;
      return barCell(
        page.slot,
        formatCount(Math.round(value)),
        (value / peak) * 100,
        tone,
      );
    }),
  }));

  return {
    rows,
    shown: visible.length,
    total,
    hasMore: visible.length < matching.length || loaded.length < total,
  };
}
