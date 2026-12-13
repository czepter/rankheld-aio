/* What the two tabs of Striking Distance print for a score and its parts. */
import type { SearchOpportunityRow } from "~~/shared/types/search-opportunities";
import type { SerpOpportunityRow } from "~~/shared/types/serp-opportunities";
import type {
  StrikingDistanceRow,
  StrikingDistanceSerp,
  StrikingDistanceSerpDevice,
} from "~~/shared/types/striking-distance";
import type { OpportunityValueBasis } from "~~/shared/utils/opportunity-score";
import { formatInt, formatPosition } from "./prototype-format";

export type Translate = (
  key: string,
  named?: Record<string, unknown>,
) => string;

export type PartKey = "demand" | "value" | "reach";

export type ScorePart = {
  key: PartKey;
  /** Points of 100, the width of the part in the bar. */
  points: number;
  name: string;
  measure: string;
  /** Position change behind the reachability measure. */
  change: PositionChange | null;
  /** Place among all rows; null when the part is missing. */
  rank: string | null;
  missing: boolean;
};

export type PositionChange = {
  text: string;
  tone: "better" | "worse" | "neutral";
};

/**
 * The change against the comparison window: a lower position is better, which
 * the server already counts as positive. Without a previous value the query is
 * new.
 */
export function chancePositionChange(
  t: Translate,
  change: number | null,
  locale = "de",
): PositionChange {
  if (change === null) return { text: t("chances.new"), tone: "neutral" };
  const rounded = Math.round(change * 10) / 10;
  if (rounded === 0) return { text: "±0", tone: "neutral" };
  return rounded > 0
    ? { text: `▲ ${formatPosition(rounded, locale)}`, tone: "better" }
    : { text: `▼ ${formatPosition(-rounded, locale)}`, tone: "worse" };
}

/** "mehr als 97 %": a percentile rounds down, so it never claims too much. */
const percentOf = (percentile: number) => Math.floor(percentile * 100 + 1e-9);

const rankText = (
  t: Translate,
  part: "demand" | "value" | "reach",
  percentile: number | null,
  pages = false,
) => {
  if (percentile === null) return null;
  const key = part === "reach" ? "closerThan" : "moreThan";
  return t(`chances.rank.${key}${pages ? "Pages" : ""}`, {
    percent: percentOf(percentile),
  });
};

/** A value in the unit of its basis; `ofPage` names the best page of a query. */
function valueMeasure(
  t: Translate,
  basis: OpportunityValueBasis,
  raw: number,
  ofPage: boolean,
  locale: string,
) {
  const suffix = ofPage ? "OfPage" : "";
  if (basis === "engagement_rate") {
    return t(`chances.measure.engagementRate${suffix}`, {
      percent: Math.round(raw * 100),
    });
  }
  const unit = basis === "key_events" ? "keyEvents" : "visits";
  return t(`chances.measure.${unit}${raw === 1 ? "One" : ""}${suffix}`, {
    count: formatInt(raw, locale),
  });
}

const missingMeasure = (t: Translate, reason: string | null) =>
  t(
    reason === "too_few_sessions"
      ? "chances.missing.tooFewSessions"
      : "chances.missing.noLandingPage",
  );

/**
 * The parts of a query score. Without any analytics data there is no value
 * part at all, so no row for it either.
 */
export function queryParts(
  t: Translate,
  row: StrikingDistanceRow,
  locale = "de",
): ScorePart[] {
  const hidden =
    row.valueMissingReason === "analytics_not_connected" ||
    row.valueMissingReason === "no_analytics_data";
  const parts: ScorePart[] = [
    {
      key: "demand",
      points: row.demand.points,
      name: t("chances.parts.demand"),
      measure: t("chances.measure.impressions", {
        count: formatInt(row.demand.raw, locale),
      }),
      change: null,
      rank: rankText(t, "demand", row.demand.percentile),
      missing: false,
    },
  ];
  if (!hidden) {
    const present = row.value.raw !== null && row.value.basis !== null;
    parts.push({
      key: "value",
      points: present ? row.value.points : 0,
      name: t("chances.parts.value"),
      measure: present
        ? valueMeasure(t, row.value.basis!, row.value.raw!, true, locale)
        : missingMeasure(t, row.valueMissingReason),
      change: null,
      rank: present ? rankText(t, "value", row.value.percentile) : null,
      missing: !present,
    });
  }
  parts.push({
    key: "reach",
    points: row.reachability.points,
    name: t("chances.parts.reach"),
    measure: t("chances.measure.position", {
      position: formatPosition(row.position, locale),
    }),
    change: chancePositionChange(t, row.change, locale),
    rank: rankText(t, "reach", row.reachability.percentile),
    missing: false,
  });
  return parts;
}

/**
 * A SERP position change: whole places, positive is better. Without a previous
 * measurement there is nothing to show (a keyword that was just tracked is not
 * "new" in the sense of a query).
 */
export function serpPositionChange(
  change: number | null,
): PositionChange | null {
  if (change === null) return null;
  if (change === 0) return { text: "±0", tone: "neutral" };
  return change > 0
    ? { text: `▲ ${change}`, tone: "better" }
    : { text: `▼ ${-change}`, tone: "worse" };
}

/**
 * The device the list shows under "SERP heute": desktop, or mobile for a
 * keyword that is only tracked there.
 */
export function serpPrimary(
  serp: StrikingDistanceSerp,
): { device: "desktop" | "mobile"; value: StrikingDistanceSerpDevice } | null {
  if (serp.desktop) return { device: "desktop", value: serp.desktop };
  if (serp.mobile) return { device: "mobile", value: serp.mobile };
  return null;
}

/** The parts of a tracked-keyword score: search volume instead of impressions. */
export function serpKeywordParts(
  t: Translate,
  row: SerpOpportunityRow,
  locale = "de",
): ScorePart[] {
  const hidden =
    row.valueMissingReason === "analytics_not_connected" ||
    row.valueMissingReason === "no_analytics_data";
  const parts: ScorePart[] = [
    {
      key: "demand",
      points: row.demand.points,
      name: t("chances.parts.demand"),
      measure:
        row.searchVolume === null
          ? t("chances.serp.measure.volumeNone")
          : t("chances.serp.measure.volume", {
              count: formatInt(row.searchVolume, locale),
            }),
      change: null,
      rank: rankText(t, "demand", row.demand.percentile),
      missing: row.searchVolume === null,
    },
  ];
  if (!hidden) {
    const present = row.value.raw !== null && row.value.basis !== null;
    parts.push({
      key: "value",
      points: present ? row.value.points : 0,
      name: t("chances.parts.value"),
      measure: present
        ? valueMeasure(t, row.value.basis!, row.value.raw!, true, locale)
        : missingMeasure(t, row.valueMissingReason),
      change: null,
      rank: present ? rankText(t, "value", row.value.percentile) : null,
      missing: !present,
    });
  }
  const { desktop, mobile } = row;
  const mobileBest =
    mobile?.position != null &&
    (desktop?.position == null || mobile.position < desktop.position);
  const best = mobileBest
    ? mobile
    : desktop?.position != null
      ? desktop
      : mobile;
  /* The device is named only where there is a second one to tell it from. */
  const key =
    desktop && mobile
      ? mobileBest
        ? "positionMobile"
        : "positionDesktop"
      : "position";
  parts.push({
    key: "reach",
    points: row.reachability.points,
    name: t("chances.parts.reach"),
    measure: t(`chances.serp.measure.${key}`, {
      position: formatPosition(row.bestPosition, locale),
    }),
    change: serpPositionChange(best?.change ?? null),
    rank: rankText(t, "reach", row.reachability.percentile),
    missing: false,
  });
  return parts;
}

/** The parts of a page score; its points are not sent, so they are derived. */
export function pageParts(
  t: Translate,
  row: SearchOpportunityRow,
  basis: OpportunityValueBasis | null,
  locale = "de",
): ScorePart[] {
  const points = (part: { weight: number; percentile: number | null }) =>
    100 * part.weight * (part.percentile ?? 0);
  const present = row.value.raw !== null && basis !== null;
  return [
    {
      key: "demand",
      points: points(row.demand),
      name: t("chances.parts.demand"),
      measure: t("chances.measure.bandImpressions", {
        count: formatInt(row.demand.raw, locale),
      }),
      change: null,
      rank: rankText(t, "demand", row.demand.percentile, true),
      missing: false,
    },
    {
      key: "value",
      points: present ? points(row.value) : 0,
      name: t("chances.parts.value"),
      measure: present
        ? valueMeasure(t, basis!, row.value.raw!, false, locale)
        : missingMeasure(t, row.valueMissingReason),
      change: null,
      rank: present ? rankText(t, "value", row.value.percentile, true) : null,
      missing: !present,
    },
    {
      key: "reach",
      points: points(row.reachability),
      name: t("chances.parts.reach"),
      measure: t("chances.measure.position", {
        position: formatPosition(row.reachability.avgPosition, locale),
      }),
      change: null,
      rank: rankText(t, "reach", row.reachability.percentile, true),
      missing: false,
    },
  ];
}

/** Hover text of one part of the bar, the calculation in words. */
export const partTitle = (part: ScorePart) =>
  [part.name, part.measure, part.rank].filter(Boolean).join(", ");

export const PART_CLASS: Record<PartKey, string> = {
  demand: "bg-blue",
  value: "bg-blue-2",
  reach: "bg-blue-3",
};

export const CHANGE_CLASS = {
  better: "text-green",
  worse: "text-red",
  neutral: "text-fg-3",
} as const;
