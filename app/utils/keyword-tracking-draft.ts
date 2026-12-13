/* The tracking settings of one keyword as an unsaved draft, and what the
   drawer derives from it: the patch to send, the hint under the target page
   and the cost line in the footer. */
import type {
  KeywordRankingDetail,
  SerpResultItem,
} from "~~/shared/types/serp-rankings";
import type { ShownBulkCostEstimate } from "~~/shared/utils/serp-cost-estimate";
import { measurementsPerMonth } from "~~/shared/utils/serp-cost-estimate";
import type { SerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";
import { ownSerpResults } from "~/utils/keyword-detail-match";

type TrackingDetail = Pick<
  KeywordRankingDetail,
  | "active"
  | "fetchFrequency"
  | "groupId"
  | "groupIsManual"
  | "targetPageUrl"
  | "lastMeasuredAt"
  | "pending"
>;

/**
 * What the user changed so far. A field that is absent is untouched. For
 * `targetPageId` and `groupId`, null is a choice: no target page, and no
 * manual group (the rules decide again).
 */
export type TrackingDraft = {
  active?: boolean;
  fetchFrequency?: SerpFetchFrequency;
  targetPageId?: string | null;
  groupId?: string | null;
};

export type TrackingPatch = {
  active?: boolean;
  fetchFrequency?: SerpFetchFrequency;
  targetPageId?: string | null;
  groupId?: string | null;
};

/** How the group of a keyword comes about, before any edit. */
export type GroupSource = "none" | "rule" | "manual";

export function groupSource(detail: TrackingDetail): GroupSource {
  if (detail.groupId === null) return "none";
  return detail.groupIsManual ? "manual" : "rule";
}

/** The URL without scheme, "www.", fragment and trailing slash. */
export function trackingUrlKey(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.replace(/\/+$/, "");
    return `${parsed.host.replace(/^www\./, "").toLowerCase()}${path}${parsed.search}`;
  } catch {
    return url.trim().replace(/\/+$/, "");
  }
}

export function pageIdForUrl(
  pages: readonly { id: string; url: string }[],
  url: string | null,
): string | null {
  if (!url) return null;
  const wanted = trackingUrlKey(url);
  return pages.find((page) => trackingUrlKey(page.url) === wanted)?.id ?? null;
}

export const effectiveActive = (
  detail: Pick<TrackingDetail, "active">,
  draft: TrackingDraft,
) => draft.active ?? detail.active;

export const effectiveFrequency = (
  detail: Pick<TrackingDetail, "fetchFrequency">,
  draft: TrackingDraft,
) => draft.fetchFrequency ?? detail.fetchFrequency;

/**
 * The fields of the draft that differ from the saved keyword. A group the
 * rules assigned counts as changed whenever one is picked: it becomes a
 * manual pick. Choosing "no group" over a rule group changes nothing, because
 * the rules assign it again.
 */
export function draftPatch(
  detail: TrackingDetail,
  draft: TrackingDraft,
  pages: readonly { id: string; url: string }[],
): TrackingPatch {
  const patch: TrackingPatch = {};
  if (draft.active !== undefined && draft.active !== detail.active) {
    patch.active = draft.active;
  }
  if (
    draft.fetchFrequency !== undefined &&
    draft.fetchFrequency !== detail.fetchFrequency
  ) {
    patch.fetchFrequency = draft.fetchFrequency;
  }
  if (draft.targetPageId !== undefined) {
    const savedId = pageIdForUrl(pages, detail.targetPageUrl);
    const unchanged =
      draft.targetPageId === savedId &&
      (draft.targetPageId !== null || detail.targetPageUrl === null);
    if (!unchanged) patch.targetPageId = draft.targetPageId;
  }
  if (draft.groupId !== undefined) {
    const source = groupSource(detail);
    const unchanged =
      source === "none"
        ? draft.groupId === null
        : source === "manual"
          ? draft.groupId === detail.groupId
          : draft.groupId === null;
    if (!unchanged) patch.groupId = draft.groupId;
  }
  return patch;
}

export const isDraftDirty = (patch: TrackingPatch) =>
  Object.keys(patch).length > 0;

/* ---- target page ---- */

export type OwnRanking = { url: string; rank: number };

export function ownRankings(
  items: readonly SerpResultItem[],
  ownDomain: string,
): OwnRanking[] {
  return ownSerpResults(items, ownDomain).map((item) => ({
    url: item.url,
    rank: item.rank,
  }));
}

export type TargetPageHint =
  | { kind: "never-measured" }
  | { kind: "none" }
  | { kind: "best"; rank: number }
  | { kind: "lower"; rank: number; betterUrl: string; betterRank: number }
  | { kind: "absent"; betterUrl: string | null; betterRank: number | null };

/**
 * What to say under the target page. `rankings` is the own results of the
 * latest SERP, best first; null when there is no SERP yet.
 */
export function targetPageHint(
  targetUrl: string | null,
  rankings: readonly OwnRanking[] | null,
): TargetPageHint {
  if (rankings === null) return { kind: "never-measured" };
  if (targetUrl === null) return { kind: "none" };
  const wanted = trackingUrlKey(targetUrl);
  const best = rankings[0] ?? null;
  const own =
    rankings.find((row) => trackingUrlKey(row.url) === wanted) ?? null;
  if (!own) {
    return {
      kind: "absent",
      betterUrl: best?.url ?? null,
      betterRank: best?.rank ?? null,
    };
  }
  if (best && best.rank < own.rank && trackingUrlKey(best.url) !== wanted) {
    return {
      kind: "lower",
      rank: own.rank,
      betterUrl: best.url,
      betterRank: best.rank,
    };
  }
  return { kind: "best", rank: own.rank };
}

export type PageChoice = { id: string; url: string; rank: number | null };

export type PageChoices = {
  /** Pages that rank for the keyword, best position first. */
  ranking: PageChoice[];
  /** The remaining pages of the project. */
  others: PageChoice[];
};

/**
 * Pages to pick from. A ranking URL the project has no page for cannot be
 * saved as a target, so it is left out rather than shown dead.
 */
export function pageChoices(
  pages: readonly { id: string; url: string }[],
  rankings: readonly OwnRanking[],
  query: string,
): PageChoices {
  const needle = query.trim().toLowerCase();
  const matches = (url: string) =>
    !needle || url.toLowerCase().includes(needle);
  const ranking: PageChoice[] = [];
  const taken = new Set<string>();
  for (const row of rankings) {
    const id = pageIdForUrl(pages, row.url);
    if (id === null || taken.has(id)) continue;
    taken.add(id);
    const page = pages.find((candidate) => candidate.id === id);
    if (page && matches(page.url)) {
      ranking.push({ id, url: page.url, rank: row.rank });
    }
  }
  const others = pages
    .filter((page) => !taken.has(page.id) && matches(page.url))
    .map((page) => ({ id: page.id, url: page.url, rank: null }));
  return { ranking, others };
}

/* ---- cost line ---- */

/** What the drawer reads of an estimate. */
type Prices = Pick<ShownBulkCostEstimate, "matched" | "byFrequencyAll">;

export type TrackingCost =
  /** Paused: no cost. `was` is the monthly cost before, when it ran. */
  | { kind: "paused"; was: number | null }
  /** Running: usual and highest monthly cost. `was` is the usual cost before, when it differs. */
  | {
      kind: "active";
      typical: number;
      worstCase: number;
      was: number | null;
    }
  /** Running, amounts hidden from owners: measurements per month. */
  | { kind: "units"; units: number }
  /** No figure to show. */
  | { kind: "unknown" };

/**
 * The footer cost line for the draft. The estimate prices this one keyword on
 * every cadence (paused or not). A figure is only returned for a state the
 * estimate really covers: without an estimate, nothing is shown but the
 * paused state, which costs nothing by definition.
 */
export function trackingCost(
  detail: Pick<TrackingDetail, "active" | "fetchFrequency">,
  draft: TrackingDraft,
  estimate: Prices | null,
): TrackingCost {
  const active = effectiveActive(detail, draft);
  const frequency = effectiveFrequency(detail, draft);
  const table =
    estimate && estimate.matched > 0 ? estimate.byFrequencyAll : null;
  const before = detail.active && table ? table[detail.fetchFrequency] : null;
  const wasTypical = before ? before.typicalUsd : null;

  if (!active) return { kind: "paused", was: wasTypical };
  if (amountsHidden(estimate)) {
    return { kind: "units", units: monthlyMeasurements(frequency) };
  }
  if (!table) return { kind: "unknown" };
  const now = table[frequency];
  const changed = !detail.active || frequency !== detail.fetchFrequency;
  return {
    kind: "active",
    typical: now.typicalUsd,
    worstCase: now.worstCaseUsd,
    was: changed ? wasTypical : null,
  };
}

/** Typical monthly cost of a cadence, null without an estimate. */
export function frequencyMonthlyUsd(
  estimate: Prices | null,
  frequency: SerpFetchFrequency,
): number | null {
  if (!estimate || estimate.matched === 0) return null;
  return estimate.byFrequencyAll?.[frequency].typicalUsd ?? null;
}

/** An estimate for this keyword that may not name amounts. */
export function amountsHidden(estimate: Prices | null): boolean {
  return !!estimate && estimate.matched > 0 && estimate.byFrequencyAll === null;
}

/** Whole measurements a cadence makes in a month: the unit shown to owners. */
export function monthlyMeasurements(frequency: SerpFetchFrequency): number {
  return Math.round(measurementsPerMonth(frequency));
}

/**
 * A monthly price for the frequency cards. Below half a cent the two-digit
 * amount would read "0,00 $", so it says "under one cent" instead.
 */
export function monthlyPriceParts(
  usd: number,
  locale: string,
): { under: boolean; amount: string } {
  const format = (value: number) =>
    new Intl.NumberFormat(locale, {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  return usd < 0.005
    ? { under: true, amount: format(0.01) }
    : { under: false, amount: format(usd) };
}
