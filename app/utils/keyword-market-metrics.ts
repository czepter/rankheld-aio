/* What opens under the keyword tiles that are not a daily series of their own:
   the search volume by month, the value of a click and the competitors ahead. */
import type {
  KeywordRankingDetail,
  RankHistoryPoint,
  SerpSnapshot,
} from "~~/shared/types/serp-rankings";
import type { DetailChartMetric } from "./detail-chart";
import { formatCount } from "~~/shared/utils/detail-format";
import { competitorsAhead } from "./keyword-detail-match";
import { formatCpc } from "./keyword-detail-model";
import type { RhFact } from "./rh-types";
import { formatOutlookMonth, volumeOutlook } from "./volume-outlook";

type Translate = (
  key: string,
  params?: Record<string, unknown>,
  plural?: number,
) => string;

export function volumeMetric(
  t: Translate,
  detail: KeywordRankingDetail,
  locale: string,
  now: Date = new Date(),
): DetailChartMetric | null {
  const outlook = volumeOutlook(detail.monthlySearches, now);
  if (
    detail.searchVolume === null ||
    !outlook.months.some((month) => month.value !== null)
  ) {
    return null;
  }
  const figures: RhFact[] = [];
  if (outlook.nextThree !== null) {
    figures.push({
      key: "nextThree",
      label: t("detail.keyword.volume.nextThree"),
      value: formatCount(outlook.nextThree, locale),
    });
  }
  if (outlook.peak) {
    figures.push({
      key: "peak",
      label: t("detail.keyword.volume.peak"),
      value: `${formatOutlookMonth(outlook.peak, locale)} · ${formatCount(outlook.peak.value!, locale)}`,
    });
  }
  return {
    key: "volume",
    label: t("detail.keyword.kpi.searchVolume"),
    title: t("detail.keyword.kpi.searchVolume"),
    subtitle: t("detail.keyword.volume.subtitle"),
    kind: "months",
    figures,
    months: outlook.months,
    series: [],
  };
}

export function cpcMetric(
  t: Translate,
  detail: KeywordRankingDetail,
  locale: string,
): DetailChartMetric | null {
  if (typeof detail.cpc !== "number") return null;
  const figures: RhFact[] = [];
  const bids = [detail.lowTopOfPageBid, detail.highTopOfPageBid].filter(
    (bid): bid is number => typeof bid === "number",
  );
  if (bids.length > 0) {
    figures.push({
      key: "bid",
      label: t("detail.keyword.value.bid"),
      value: `${bids.map((bid) => formatCpc(bid, locale)).join(" – ")} €`,
    });
  }
  if (typeof detail.competitionIndex === "number") {
    figures.push({
      key: "competitionIndex",
      label: t("detail.keyword.value.competitionIndex"),
      value: t("detail.keyword.value.ofHundred", {
        value: detail.competitionIndex,
      }),
    });
  }
  if (figures.length === 0) return null;
  return {
    key: "cpc",
    label: t("detail.keyword.kpi.cpc"),
    title: t("detail.keyword.kpi.cpc"),
    kind: "figures",
    figures,
    series: [],
  };
}

export function aheadMetric(input: {
  t: Translate;
  snapshot: SerpSnapshot;
  history: readonly RankHistoryPoint[];
  /** Detail page of a tracked competitor, by domain. */
  links: Record<string, string>;
  subtitle: string;
}): DetailChartMetric | null {
  const { t, snapshot, history, links } = input;
  const { ownRank, competitors } = snapshot;
  if (!competitorsAhead(competitors, ownRank)) return null;
  const isAhead = (rank: number, own: number | null) =>
    own === null || rank < own;
  const figures: RhFact[] = competitors
    .flatMap((competitor) =>
      competitor.rank !== null && isAhead(competitor.rank, ownRank)
        ? [{ ...competitor, rank: competitor.rank }]
        : [],
    )
    .sort((a, b) => a.rank - b.rank)
    .map((competitor) => ({
      key: competitor.domain,
      label: competitor.label ?? competitor.domain,
      value: t("detail.keyword.ahead.place", { place: competitor.rank }),
      to: links[competitor.domain],
    }));
  return {
    key: "ahead",
    label: t("detail.keyword.kpi.ahead"),
    title: t("detail.keyword.kpi.ahead"),
    subtitle: input.subtitle,
    kind: "bar",
    axis: "count",
    unit: t("detail.keyword.ahead.unit"),
    figures,
    series: [
      {
        key: "ahead",
        name: t("detail.keyword.kpi.ahead"),
        color: "blue",
        points: history.map((point) => ({
          date: point.date,
          value: point.competitorRanks
            ? point.competitorRanks.filter((entry) =>
                isAhead(entry.rank, point.exactRank),
              ).length
            : null,
        })),
      },
    ],
  };
}
