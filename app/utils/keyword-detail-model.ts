/* What the keyword detail shows, derived from the two payloads. A value that a
   source does not have is left out, never shown as zero. */
import type {
  QueryRow,
  ProjectPageListItem,
} from "~/composables/useProjectData";
import type { KeywordTargetStatus } from "~~/shared/types/keyword-target-pages";
import type {
  KeywordRankingDetail,
  RankHistoryPoint,
  SerpGapDay,
  SerpSnapshot,
} from "~~/shared/types/serp-rankings";
import type { PerformanceTrendPoint } from "~~/shared/utils/project-performance-chart";
import type { RhFact, RhKpiItem } from "~/utils/rh-types";
import type { DetailChartMetric } from "./detail-chart";
import {
  formatAveragePosition,
  formatCount,
  formatPercentNumber,
  formatPercentValue,
  formatRankChange,
} from "~~/shared/utils/detail-format";
import { localeNumber } from "~~/shared/utils/locale-tag";
import { formatShortDay } from "./rh-chart";
import { clickRate } from "./detail-trend";
import { serpFoundRateCaption } from "./serp-found-rate";
import { unknownRankHint, unknownRankLabel } from "./unknown-rank";
import { classifyPresence } from "~~/shared/utils/serp-presence";
import {
  competitorsAhead,
  topHistoryCompetitors,
} from "./keyword-detail-match";
import {
  deltaTone,
  formatCountDelta,
  formatPercentDelta,
  formatPointDelta,
  formatPositionDelta,
  type DeltaTranslate,
} from "~~/shared/utils/rh-delta";

export type QueryDetailData = {
  query: string | null;
  keywordQuery: {
    id: string;
    firstSeenDate: string | null;
    lastSeenDate: string | null;
    targetPage: { id: string | null; url: string } | null;
  } | null;
  targetStatus: KeywordTargetStatus;
  /**
   * Always "all". `gsc_daily_query_page` has no country column and GSC's
   * query x page x country cross-section is never synced, so the ranked pages
   * cover every country no matter what the country filter says. The filter
   * does narrow the trend chart, so the page has to say so.
   */
  pageAttributionCountryScope: "all";
  requestedCountry: string;
  pages: ProjectPageListItem[];
  historicalPages: Array<ProjectPageListItem & { lastDate: string }>;
  trend: PerformanceTrendPoint[];
  deltas: {
    clicks: number | null;
    impressions: number | null;
    ctr: number;
    position: number;
  };
  coverage: {
    pageCount: number;
    pageCountDelta: number;
    bestPosition: number | null;
    bestPositionDelta: number;
    top3Count: number;
    top3CountDelta: number;
    top10Count: number;
    top10CountDelta: number;
  };
  bestPage: ProjectPageListItem | null;
  lastDate: string | null;
};

type Translate = (
  key: string,
  params?: Record<string, unknown>,
  plural?: number,
) => string;

/** Percent changes of clicks and impressions, a point change of the CTR. */
export const percentChange = (
  delta: number | null | undefined,
  locale = "de",
) =>
  typeof delta === "number"
    ? {
        change: formatPercentDelta(delta, locale),
        tone: deltaTone(delta, { digits: 1 }),
      }
    : {};

export const pointChange = (
  t: DeltaTranslate,
  delta: number | null | undefined,
  locale = "de",
) =>
  typeof delta === "number"
    ? { change: formatPointDelta(t, delta, locale), tone: deltaTone(delta) }
    : {};

/** Average position, current minus previous: a negative number is better. */
export const positionChange = (
  t: DeltaTranslate,
  delta: number | null | undefined,
  locale = "de",
) =>
  typeof delta === "number"
    ? {
        change: formatPositionDelta(t, delta, locale),
        tone: deltaTone(delta, { lowerIsBetter: true, digits: 1 }),
      }
    : {};

const cpcFormat = localeNumber({
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** "1,85" */
export const formatCpc = (value: number, locale = "de") =>
  cpcFormat(value, locale);

/** The own organic result's place on the whole page ("Stelle N"), if known. */
export function ownPagePlace(snapshot: SerpSnapshot | null): number | null {
  if (!snapshot || snapshot.ownRank === null) return null;
  const own = snapshot.items.find((item) => item.rank === snapshot.ownRank);
  return typeof own?.rankAbsolute === "number" ? own.rankAbsolute : null;
}

/** The last stored month is the current one. Empty without data. */
export function volumeBars(
  months: KeywordRankingDetail["monthlySearches"] | undefined,
): NonNullable<RhKpiItem["bars"]> {
  if (!months || months.length === 0) return [];
  return months.map((month, index) => ({
    value: month.searchVolume ?? 0,
    current: index === months.length - 1,
  }));
}

export function keywordKpis(input: {
  t: Translate;
  detail: KeywordRankingDetail | null;
  snapshot: SerpSnapshot | null;
  row: QueryRow | null;
  deltas: QueryDetailData["deltas"] | null;
  locale?: string;
}): RhKpiItem[] {
  const { t, detail, snapshot, row, deltas, locale = "de" } = input;
  const items: RhKpiItem[] = [];

  if (detail) {
    if (!detail.pending && detail.lastMeasuredAt) {
      /* `change` is previous minus current, so positive already means
         improved and must not be turned around again. */
      const change = formatRankChange(t, detail.change, locale);
      const onPage = ownPagePlace(snapshot);
      /* A spot in the similar-sites block is no ranking: the value stays "—"
         and only the line below says where the domain does show up. */
      const blockOnly =
        classifyPresence(
          detail.position,
          detail.compareSites.latest?.ownPosition ?? null,
        ) === "block";
      const unranked = () =>
        detail.positionUnknown
          ? unknownRankHint(t, detail.checkedDepth)
          : t(
              blockOnly
                ? "serp.compareSites.inBlock"
                : "detail.keyword.kpi.notRanking",
            );
      items.push({
        key: "position",
        label: t("detail.keyword.kpi.position"),
        value:
          detail.position !== null
            ? String(detail.position)
            : detail.positionUnknown
              ? unknownRankLabel(t)
              : "—",
        change: detail.position === null ? unranked() : change,
        tone: detail.position === null ? "neutral" : deltaTone(detail.change),
        ...(onPage === null
          ? {}
          : { note: t("detail.keyword.kpi.onPage", { rank: onPage }) }),
      });
    }
  } else if (row && row.position !== null) {
    items.push({
      key: "position",
      label: t("detail.keyword.kpi.avgPosition"),
      value: formatAveragePosition(row.position, locale),
      ...positionChange(t, deltas?.position, locale),
    });
  }

  if (row) {
    items.push(
      {
        key: "clicks",
        label: t("detail.keyword.kpi.clicks"),
        value: formatCount(row.clicks, locale),
        ...percentChange(deltas?.clicks, locale),
      },
      {
        key: "impressions",
        label: t("detail.keyword.kpi.impressions"),
        value: formatCount(row.impressions, locale),
        ...percentChange(deltas?.impressions, locale),
      },
      {
        key: "ctr",
        label: t("detail.keyword.kpi.ctr"),
        value: formatPercentNumber(row.ctr, locale),
        unit: "%",
        ...pointChange(t, deltas?.ctr, locale),
      },
    );
  }

  if (detail && detail.searchVolume !== null) {
    const bars = volumeBars(detail.monthlySearches);
    items.push({
      key: "volume",
      label: t("detail.keyword.kpi.searchVolume"),
      value: formatCount(detail.searchVolume, locale),
      ...(bars.length > 0
        ? { unit: t("detail.keyword.kpi.perMonthAvg"), bars }
        : {
            change: t("detail.keyword.kpi.perMonth"),
            tone: "neutral" as const,
          }),
    });
  }

  if (detail && typeof detail.cpc === "number") {
    items.push({
      key: "cpc",
      label: t("detail.keyword.kpi.cpc"),
      value: formatCpc(detail.cpc, locale),
      unit: "€",
      ...(detail.competition
        ? {
            change: t(`detail.keyword.kpi.competition.${detail.competition}`),
            tone: "neutral" as const,
          }
        : {}),
    });
  }

  const ahead =
    detail && snapshot
      ? competitorsAhead(snapshot.competitors, snapshot.ownRank)
      : null;
  if (ahead) {
    items.push({
      key: "ahead",
      label: t("detail.keyword.kpi.ahead"),
      value: String(ahead.ahead),
      change: t("detail.keyword.kpi.aheadOf", { total: ahead.total }),
      tone: "neutral",
    });
  }

  /* The strip has six cells. When the number-heavy Search Console half and the
     keyword market numbers all exist, the CTR (the least telling one) yields
     so the row stays one line. */
  if (items.length > 6) {
    return items.filter((item) => item.key !== "ctr");
  }
  return items;
}

/** GSC reports CTR and position per day only where it has them. */
const trendPoints = (
  trend: readonly PerformanceTrendPoint[],
  key: "clicks" | "impressions" | "position",
) =>
  trend.map((point) => ({
    date: point.date,
    value: typeof point[key] === "number" ? (point[key] as number) : null,
  }));

/**
 * The days of a keyword's history on which a place is unknown because the
 * list does not count as measured (listCoverage): for the own page when it is
 * not in that list, for a competitor (`domain`) likewise. The chart bridges them with
 * a dashed line and names the reason (RANKH-160).
 */
export function historyGapDays(
  history: readonly RankHistoryPoint[],
  of: "own" | "competitor",
  domain?: string,
): SerpGapDay[] {
  const unknown = (point: RankHistoryPoint) =>
    of === "own"
      ? point.rankUnknown
      : point.listShort === true &&
        !point.competitorRanks?.some((entry) => entry.domain === domain);
  return history.flatMap((point) =>
    unknown(point)
      ? [
          {
            date: point.date,
            reasons: [
              {
                kind: "shortList" as const,
                count: 1,
                checkedDepth: point.checkedDepth,
                measuredOn: null,
                of,
              },
            ],
          },
        ]
      : [],
  );
}

export function keywordChartMetrics(input: {
  t: Translate;
  /** True when the SERP half of the page is shown. */
  tracked: boolean;
  daily: boolean;
  ownName: string;
  history: readonly RankHistoryPoint[];
  /** Null without a matching Search Console query. */
  gscTrend: readonly PerformanceTrendPoint[] | null;
  countryFiltered: boolean;
  locale?: string;
}): DetailChartMetric[] {
  const { t, tracked, history, gscTrend, locale = "de" } = input;
  const rivals = tracked ? topHistoryCompetitors(history) : [];
  const countryNote =
    tracked && input.countryFiltered
      ? t("detail.keyword.chart.countryNote")
      : null;
  const sentence = (...parts: Array<string | null>) =>
    parts.filter(Boolean).join(" · ");

  const metrics: DetailChartMetric[] = [
    {
      key: "position",
      label: t("detail.keyword.chart.position"),
      title: t(
        !tracked
          ? "detail.keyword.chart.avgPositionTitle"
          : input.daily
            ? "detail.keyword.chart.positionDailyTitle"
            : "detail.keyword.chart.positionTitle",
      ),
      subtitle: tracked
        ? sentence(
            t(
              rivals.length > 0
                ? "detail.keyword.chart.positionRivals"
                : "detail.keyword.chart.positionOwn",
            ),
            countryNote,
          )
        : t("detail.keyword.chart.avgPositionSubtitle"),
      kind: "line",
      inverted: true,
      axis: "position",
      bridgeGaps: tracked,
      series: [
        {
          key: "own",
          name: input.ownName,
          color: "blue",
          own: true,
          ...(tracked ? { gaps: historyGapDays(history, "own") } : {}),
          points: tracked
            ? history.map((point) => ({
                date: point.date,
                value: point.exactRank,
              }))
            : trendPoints(gscTrend ?? [], "position"),
        },
        ...rivals.map((rival, index) => ({
          key: rival.domain,
          name: rival.label ?? rival.domain,
          color: index === 0 ? ("orange" as const) : ("grey" as const),
          gaps: historyGapDays(history, "competitor", rival.domain),
          points: history.map((point) => ({
            date: point.date,
            value:
              point.competitorRanks?.find(
                (entry) => entry.domain === rival.domain,
              )?.rank ?? null,
          })),
        })),
      ],
    },
    {
      key: "clicks",
      label: t("detail.keyword.chart.clicks"),
      title: t("detail.keyword.chart.clicksTitle"),
      subtitle: gscTrend
        ? t("detail.keyword.chart.gscSource")
        : t("detail.keyword.chart.clicksMeasuredDays"),
      kind: "bar",
      axis: "count",
      unit: t("detail.keyword.chart.clicks"),
      series: [
        {
          key: "clicks",
          name: t("detail.keyword.chart.clicks"),
          color: "blue",
          points: gscTrend
            ? trendPoints(gscTrend, "clicks")
            : history.map((point) => ({
                date: point.date,
                value: point.gscClicks,
              })),
        },
      ],
    },
  ];

  if (gscTrend) {
    metrics.push({
      key: "impressions",
      label: t("detail.keyword.chart.impressions"),
      title: t("detail.keyword.chart.impressionsTitle"),
      subtitle: t("detail.keyword.chart.gscSource"),
      kind: "line",
      axis: "count",
      series: [
        {
          key: "impressions",
          name: t("detail.keyword.chart.impressions"),
          color: "blue",
          points: trendPoints(gscTrend, "impressions"),
        },
      ],
    });
    metrics.push({
      key: "ctr",
      label: t("detail.keyword.kpi.ctr"),
      title: t("detail.metrics.ctrTitle"),
      subtitle: t("detail.keyword.chart.gscSource"),
      kind: "line",
      axis: "ratio",
      format: (value: number) => formatPercentValue(value, locale),
      series: [
        {
          key: "ctr",
          name: t("detail.keyword.kpi.ctr"),
          color: "blue",
          points: gscTrend.map((point) => ({
            date: point.date,
            value: clickRate(point),
          })),
        },
      ],
    });
  }

  if (tracked) {
    metrics.push({
      key: "serpMovement",
      /* No tile of its own; it is offered next to the position. */
      under: "position",
      label: t("detail.keyword.chart.movement"),
      title: t("detail.keyword.chart.movementTitle"),
      subtitle: sentence(
        t("detail.keyword.chart.movementSubtitle"),
        countryNote,
      ),
      kind: "bar",
      axis: "count",
      unit: t("detail.keyword.chart.movementUnit"),
      series: [
        {
          key: "serpMovement",
          name: t("detail.keyword.chart.movement"),
          color: "blue",
          points: history.map((point) => ({
            date: point.date,
            value: point.serpMovement,
          })),
        },
      ],
    });
  }

  return metrics;
}

const withNote = (value: string, note: string | null) =>
  note ? `${value} (${note})` : value;

/**
 * The headline numbers of the selected period that have no tile or chart of
 * their own: from the tracking, then from the query's ranked pages.
 */
export function keywordPeriodFacts(input: {
  t: Translate;
  detail: KeywordRankingDetail | null;
  snapshot: SerpSnapshot | null;
  coverage: QueryDetailData["coverage"] | null;
  locale?: string;
}): RhFact[] {
  const { t, detail, snapshot, coverage, locale = "de" } = input;
  const facts: RhFact[] = [];
  const add = (key: string, value: string) =>
    facts.push({ key, label: t(`detail.keyword.facts.${key}`), value });
  const onDay = (position: number, date: string | null) =>
    date
      ? t("detail.keyword.facts.onDay", {
          position,
          date: formatShortDay(date, locale),
        })
      : String(position);

  if (detail) {
    if (detail.avgPosition !== null) {
      add(
        "avgPosition",
        withNote(
          formatAveragePosition(detail.avgPosition, locale),
          detail.avgPositionDelta === null
            ? null
            : formatPositionDelta(t, detail.avgPositionDelta, locale),
        ),
      );
    }
    /* How many measured days the average rests on. */
    const foundRate = serpFoundRateCaption(detail, t);
    if (foundRate) add("foundRate", foundRate);
    if (detail.bestPosition !== null) {
      add("best", onDay(detail.bestPosition, detail.bestPositionDate));
    }
    if (detail.worstPosition !== null) {
      add("worst", onDay(detail.worstPosition, detail.worstPositionDate));
    }
    if (detail.bestPosition !== null && detail.worstPosition !== null) {
      const places = detail.worstPosition - detail.bestPosition;
      add("range", t("detail.keyword.facts.places", { count: places }, places));
    }
    if (snapshot) {
      /* Without an earlier measurement there is no movement to report. */
      add(
        "movement",
        snapshot.previousMeasuredAt !== null
          ? t("serp.detail.kpi.movementDetail", {
              entered: snapshot.movement.entered,
              left: snapshot.movement.left,
            })
          : "—",
      );
    }
    if (detail.gscAvgPosition !== null) {
      add(
        "gscAvgPosition",
        formatAveragePosition(detail.gscAvgPosition, locale),
      );
    }
    if (detail.gscClicks !== null) {
      add("gscClicks", formatCount(detail.gscClicks, locale));
    }
  }

  if (coverage && coverage.pageCount > 0) {
    add(
      "pageCount",
      withNote(
        formatCount(coverage.pageCount, locale),
        formatCountDelta(coverage.pageCountDelta, locale),
      ),
    );
    if (coverage.bestPosition !== null) {
      add(
        "bestPagePosition",
        withNote(
          formatAveragePosition(coverage.bestPosition, locale),
          formatPositionDelta(t, coverage.bestPositionDelta, locale),
        ),
      );
    }
    add(
      "top3Pages",
      withNote(
        formatCount(coverage.top3Count, locale),
        formatCountDelta(coverage.top3CountDelta, locale),
      ),
    );
    add(
      "top10Pages",
      withNote(
        formatCount(coverage.top10Count, locale),
        formatCountDelta(coverage.top10CountDelta, locale),
      ),
    );
  }

  return facts;
}
