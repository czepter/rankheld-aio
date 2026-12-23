/**
 * The five headline figures of the SERP overview. The app's own strip and the
 * shared page both write them through here, so they cannot drift apart.
 */
import {
  deltaTone,
  formatCountDelta,
  formatPointDelta,
  formatPositionDelta,
  type DeltaTone,
  type DeltaTranslate,
} from "~~/shared/utils/rh-delta";
import { shareNumber } from "./share-view";

import type { ShareOverviewData } from "~~/shared/types/share";

export type HeadlineKey =
  "keywords" | "visibility" | "averagePosition" | "top3" | "top10";

export type HeadlineFigures = {
  values: Record<HeadlineKey, number | null>;
  changes: ShareOverviewData["changes"];
};

export type HeadlineTile = {
  key: HeadlineKey;
  /** "—" without a figure; the visibility comes without its percent sign. */
  value: string;
  /** null without a figure to compare with. */
  change: string | null;
  tone: DeltaTone;
};

export function headlineTiles(
  t: DeltaTranslate,
  { values, changes }: HeadlineFigures,
  locale = "de",
): HeadlineTile[] {
  const tile = (
    key: HeadlineKey,
    delta: number | null = null,
    format: (delta: number) => string = String,
    options: Parameters<typeof deltaTone>[1] = {},
  ): HeadlineTile => {
    const value = values[key];
    const compared = value !== null && delta !== null;
    return {
      key,
      value: value === null ? "—" : shareNumber(value, locale),
      change: compared ? format(delta) : null,
      tone: compared ? deltaTone(delta, options) : "neutral",
    };
  };
  const count = (delta: number) => formatCountDelta(delta, locale);

  return [
    tile("keywords"),
    tile(
      "visibility",
      changes.visibility,
      (delta) => formatPointDelta(t, delta, locale),
      { digits: 1 },
    ),
    tile(
      "averagePosition",
      changes.averagePosition,
      (delta) => formatPositionDelta(t, delta, locale),
      { lowerIsBetter: true, digits: 1 },
    ),
    tile("top3", changes.top3, count, { digits: 0 }),
    tile("top10", changes.top10, count, { digits: 0 }),
  ];
}

/**
 * The figures of a shared overview: the own row of the comparison, and the
 * newest day of the trend with a position.
 */
export const sharedHeadline = (data: ShareOverviewData): HeadlineFigures => ({
  values: {
    keywords: data.counts.keywordCount,
    visibility: data.competitors.find((row) => row.isOwn)?.visibility ?? null,
    averagePosition:
      data.trend.findLast((point) => point.averagePosition !== null)
        ?.averagePosition ?? null,
    top3: data.counts.top3,
    top10: data.counts.top10,
  },
  changes: data.changes,
});
