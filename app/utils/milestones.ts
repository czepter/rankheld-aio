/* What the milestone page shows of a track: the tile, the medals of a row and
   the track to open first. The rules themselves live in shared/utils. */
import type { MilestoneTrack } from "~~/shared/types/milestones";
import {
  levelWindow,
  nextLevelIndex,
  progressPercent,
  remainingToNext,
} from "~~/shared/utils/milestones";

import {
  formatCount,
  formatDecimal,
  formatIsoDay,
} from "~~/shared/utils/detail-format";
import { formatShortDay } from "./rh-chart";
import type { Translate } from "../../shared/utils/messages";

const DASH = "–";

/** "412", "2,5k", "100k", "1M": the label that fits inside a medal. */
export function shortLevel(value: number, locale = "de"): string {
  if (value < 1000) return formatCount(value, locale);
  if (value >= 1_000_000) return `${formatDecimal(value / 1_000_000, locale)}M`;
  return `${formatDecimal(value / 1000, locale)}k`;
}

export type MilestoneTile = {
  value: string;
  /** "von 500"; absent without data or once every level is reached. */
  unit?: string;
  /** "noch 88"; absent without data or once every level is reached. */
  note?: string;
  /** Percent towards the next level; null without data. */
  meter: number | null;
};

export function milestoneTile(
  track: MilestoneTrack,
  t: Translate,
  locale = "de",
): MilestoneTile {
  if (track.state !== "ready" || track.current === null) {
    return { value: DASH, meter: null };
  }
  const next = track.levels[nextLevelIndex(track.levels)];
  const meter = progressPercent(track.current, track.levels);
  if (!next) return { value: formatCount(track.current, locale), meter };
  return {
    value: formatCount(track.current, locale),
    unit: t("milestones.ofNext", { value: formatCount(next.value, locale) }),
    note: t("milestones.remaining", {
      count: formatCount(remainingToNext(track.current, track.levels), locale),
    }),
    meter,
  };
}

/** The first track with data opens on load; none opens when none has. */
export const firstOpenKey = (tracks: readonly MilestoneTrack[]) =>
  tracks.find((track) => track.state === "ready")?.key ?? null;

export type MilestoneStep = {
  value: number;
  label: string;
  kind: "done" | "next" | "later";
  /** Reached day under a medal; empty for the others. */
  date: string;
  percent: number;
};

/** The medals of one row, at most seven, with their captions. */
export function milestoneSteps(
  track: MilestoneTrack,
  locale = "de",
  shortDate = false,
): MilestoneStep[] {
  const nextIndex = nextLevelIndex(track.levels);
  const { start, levels } = levelWindow(track.levels, nextIndex);
  const percent =
    track.current === null ? 0 : progressPercent(track.current, track.levels);
  return levels.map((level, offset) => {
    const index = start + offset;
    const kind: MilestoneStep["kind"] =
      level.reachedOn !== null
        ? "done"
        : index === nextIndex && track.state === "ready"
          ? "next"
          : "later";
    return {
      value: level.value,
      label: shortLevel(level.value, locale),
      kind,
      date:
        level.reachedOn === null
          ? ""
          : shortDate
            ? formatShortDay(level.reachedOn, locale)
            : formatIsoDay(level.reachedOn, locale),
      percent: kind === "next" ? percent : 0,
    };
  });
}
