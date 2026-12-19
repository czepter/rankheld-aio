/*
 * The Bing side of the keyword group pages: which blocks a source choice
 * shows, the cells of a group row and the facts of one group. Pure; the
 * wording comes in as arguments. Positions are never combined across sources,
 * and a group Bing has no member row for shows dashes, never zeros.
 */

import type { BingGroupRow, BingWeeks } from "~~/shared/types/bing";
import type { RhFact } from "~/utils/rh-types";
import {
  formatInt,
  formatOptionalPosition,
  formatPct,
} from "~/utils/prototype-format";
import type { BingReadOutcome } from "~/utils/bing-section";
import { listMode } from "~/utils/search-performance-view";

const DASH = "—";

/** What the page draws: Google as today, Bing alone, or both side by side. */
export type GroupsView = "google" | "bing" | "all";

/** Same rule as the other lists: see `listMode`. */
export const groupsView = listMode;

export type BingNotice = "failed" | "country" | "brand";

/**
 * Why the Bing figures are missing although they were asked for; null while
 * they show, while the answer is still loading or when Bing was not asked.
 */
export function bingNotice(input: {
  includeBing: boolean;
  requestFailed: boolean;
  outcome: BingReadOutcome | null;
}): BingNotice | null {
  if (!input.includeBing) return null;
  if (input.requestFailed) return "failed";
  const outcome = input.outcome;
  if (!outcome || outcome.usable) return null;
  if (outcome.reason === "country_filter") return "country";
  if (outcome.reason === "brand_filter") return "brand";
  return "failed";
}

/** A row has Bing figures only when at least one member had a weekly row. */
export const hasBingNumbers = (row: BingGroupRow | null | undefined) =>
  !!row && row.matchedMembers > 0;

export type BingGroupCells = {
  clicks: string;
  impressions: string;
  ctr: string;
  position: string;
  members: string;
  clicksSort: number | null;
  impressionsSort: number | null;
  ctrSort: number | null;
  positionSort: number | null;
  membersSort: number | null;
};

/** The cells of one group row for the Bing block. */
export function bingGroupCells(
  row: BingGroupRow | null | undefined,
  locale: string,
  membersText: (matched: number, total: number) => string,
): BingGroupCells {
  if (!row) {
    return {
      clicks: DASH,
      impressions: DASH,
      ctr: DASH,
      position: DASH,
      members: DASH,
      clicksSort: null,
      impressionsSort: null,
      ctrSort: null,
      positionSort: null,
      membersSort: null,
    };
  }
  const members = membersText(row.matchedMembers, row.totalMembers);
  if (!hasBingNumbers(row)) {
    return {
      clicks: DASH,
      impressions: DASH,
      ctr: DASH,
      position: DASH,
      members,
      clicksSort: null,
      impressionsSort: null,
      ctrSort: null,
      positionSort: null,
      membersSort: row.matchedMembers,
    };
  }
  return {
    clicks: formatInt(row.clicks, locale),
    impressions: formatInt(row.impressions, locale),
    ctr: formatPct(row.ctr, locale),
    position: formatOptionalPosition(row.position, locale),
    members,
    clicksSort: row.clicks,
    impressionsSort: row.impressions,
    ctrSort: row.ctr,
    positionSort: row.position,
    membersSort: row.matchedMembers,
  };
}

export type BingGroupFactLabels = {
  clicks: string;
  impressions: string;
  ctr: string;
  position: string;
  members: string;
};

/** The facts of one group in Bing's weeks; empty when Bing has no figures. */
export function bingGroupFacts(
  row: BingGroupRow | null | undefined,
  labels: BingGroupFactLabels,
  locale: string,
  membersText: (matched: number, total: number) => string,
): RhFact[] {
  if (!row) return [];
  const members: RhFact = {
    key: "members",
    label: labels.members,
    value: membersText(row.matchedMembers, row.totalMembers),
  };
  if (!hasBingNumbers(row)) return [members];
  return [
    {
      key: "clicks",
      label: labels.clicks,
      value: formatInt(row.clicks, locale),
    },
    {
      key: "impressions",
      label: labels.impressions,
      value: formatInt(row.impressions, locale),
    },
    { key: "ctr", label: labels.ctr, value: formatPct(row.ctr, locale) },
    {
      key: "position",
      label: labels.position,
      value: formatOptionalPosition(row.position, locale),
    },
    members,
  ];
}

/** The weeks of a Bing answer hold at least one whole week. */
export const hasBingWeeks = (weeks: BingWeeks) => !!weeks.from && !!weeks.to;
