/* What the detail of a measure shows: its effect, the comparison it came from
   and its history. Pure, so the panel only draws it. */
import type { MeasureDto, MeasureEffect } from "~~/shared/types/measures";

import { formatCount, formatDecimal } from "~~/shared/utils/detail-format";
import { deltaTone, type DeltaTone } from "~~/shared/utils/rh-delta";
import { formatGapValue } from "~~/shared/utils/page-comparison-gaps";
import type { Translate } from "../../shared/utils/messages";
import { DASH } from "~~/shared/utils/page-comparison-format";
import { formatSignedPercent } from "./measures";

export type EffectLine = {
  key: "clicks" | "position";
  /** What the numbers belong to; the position has no basis of its own. */
  basis: MeasureEffect["basis"];
  /** `pending`: the 14 days are not over; `none`: nothing to compare. */
  state: "ready" | "pending" | "none";
  /** The window is still filling up. */
  partial: boolean;
  before: string;
  after: string;
  /** "+18 %", only for the clicks. */
  change: string | null;
  tone: DeltaTone;
  /** First day with the complete window, YYYY-MM-DD. */
  completeFrom: string;
};

/** The two lines of "Wirkung". */
export function effectLines(
  effect: MeasureEffect,
  locale = "de",
): EffectLine[] {
  const { clicks, position } = effect;
  const pending = clicks.status === "pending";
  const partial = clicks.status === "partial";
  const clicksReady =
    (clicks.status === "complete" || partial) &&
    clicks.before !== null &&
    clicks.after !== null;
  const positionReady =
    !pending &&
    (clicks.status === "complete" || partial) &&
    position.before !== null &&
    position.after !== null;

  const common = {
    basis: effect.basis,
    partial,
    completeFrom: effect.completeFrom,
  };
  return [
    {
      ...common,
      key: "clicks",
      state: pending ? "pending" : clicksReady ? "ready" : "none",
      before:
        clicks.before === null ? DASH : formatCount(clicks.before, locale),
      after: clicks.after === null ? DASH : formatCount(clicks.after, locale),
      change:
        clicksReady && clicks.deltaPercent !== null
          ? formatSignedPercent(Math.round(clicks.deltaPercent), locale)
          : null,
      tone: deltaTone(clicks.deltaPercent, { digits: 0 }),
    },
    {
      ...common,
      key: "position",
      state: pending ? "pending" : positionReady ? "ready" : "none",
      before:
        position.before === null
          ? DASH
          : formatDecimal(position.before, locale),
      after:
        position.after === null ? DASH : formatDecimal(position.after, locale),
      change: null,
      tone: "neutral",
    },
  ];
}

export type EvidenceColumn = {
  /** "Du", "Platz 1" or the domain. */
  label: string;
  value: string;
  own: boolean;
  /** The own value, when it is worse than every rival's. */
  bad: boolean;
};

/** The values of the comparison's gap, own page first. */
export function evidenceColumns(
  evidence: NonNullable<MeasureDto["evidence"]>,
  t: Translate,
  locale = "de",
): EvidenceColumn[] {
  return evidence.pages.map((page, index) => ({
    label:
      index === 0
        ? t("measures.list.detail.you")
        : page.rank === null
          ? page.domain
          : t("measures.list.detail.rank", { rank: page.rank }),
    value: formatGapValue(evidence.gapKey, evidence.values[index], t, locale),
    own: index === 0,
    bad: index === 0 && evidence.ownWorse === true,
  }));
}

export type HistoryEntry = {
  key: "created" | "createdFromComparison" | "suggested" | "done";
  /** YYYY-MM-DD. */
  day: string;
};

/** What happened to the measure, oldest first. */
export function historyEntries(
  measure: MeasureDto,
  createdDay: string,
): HistoryEntry[] {
  const created: HistoryEntry["key"] = measure.evidence
    ? "createdFromComparison"
    : measure.status === "suggested"
      ? "suggested"
      : "created";
  return [
    { key: created, day: createdDay },
    ...(measure.status === "done" && measure.doneOn
      ? [{ key: "done" as const, day: measure.doneOn }]
      : []),
  ];
}
