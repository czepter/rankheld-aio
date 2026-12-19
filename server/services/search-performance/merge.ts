/**
 * Pure rules of the combined Search Performance lists. One row per key over
 * the union of Google and Bing: clicks and impressions are summed, the click
 * rate is derived from the sums and the position is the mean of both sources
 * weighted by impressions.
 *
 * The change column is the 7-day trend on every source: Search Console's own
 * (last 7 days against the 7 before) and, for Bing, its last whole week
 * against the week before. A row with both sources gets the mean of the two,
 * weighted by the impressions each source reported for the period; a row of
 * one source keeps that source's trend. No previous position is rebuilt from
 * a current position and a change.
 */

import {
  pageIdentityKey,
  type ProjectPageIdentity,
} from "#server/utils/project-pages";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import type { KeywordGroupSummary } from "~~/shared/types/keyword-groups";

export const COMBINED_QUERY_CAP = 500;

export type Metrics = {
  clicks: number;
  impressions: number;
  position: number | null;
};

/** The impressions and impression-weighted position a source reported. */
export type PreviousSide = {
  impressions: number;
  position: number | null;
};

/**
 * Per key the impressions and the impression-weighted position over all rows
 * that share the key (variants of one query or page).
 */
export function accumulatePositions(
  rows: readonly {
    key: string;
    impressions: number;
    position: number | null | undefined;
  }[],
): Map<string, PreviousSide> {
  const parts = new Map<
    string,
    { impressions: number; weighted: number; weight: number }
  >();
  for (const row of rows) {
    const part = parts.get(row.key) ?? {
      impressions: 0,
      weighted: 0,
      weight: 0,
    };
    part.impressions += row.impressions;
    if (
      row.position !== null &&
      row.position !== undefined &&
      Number.isFinite(row.position) &&
      row.position > 0
    ) {
      const weight = row.impressions > 0 ? row.impressions : 1;
      part.weighted += row.position * weight;
      part.weight += weight;
    }
    parts.set(row.key, part);
  }
  return new Map(
    [...parts].map(([key, part]) => [
      key,
      {
        impressions: part.impressions,
        position: part.weight > 0 ? part.weighted / part.weight : null,
      },
    ]),
  );
}

/**
 * Bing's 7-day trend per key: the position of the week before minus the
 * position of the last week, so a positive figure is a better rank (as
 * Search Console's change). A key missing in either week has no trend.
 */
export function trendChanges(
  last: ReadonlyMap<string, PreviousSide>,
  before: ReadonlyMap<string, PreviousSide>,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const [key, now] of last) {
    const then = before.get(key);
    if (now.position === null || !then || then.position === null) continue;
    out.set(key, changeBetween(now.position, then.position));
  }
  return out;
}

/** The 7-day trend between two positions; null when either is missing. */
export function trendBetween(
  last: number | null,
  before: number | null,
): number | null {
  if (last === null || before === null) return null;
  return changeBetween(last, before);
}

export type TrendPart = {
  change: number | null | undefined;
  /** The impressions of the source over the period. */
  weight: number;
};

/**
 * Mean of the sources' trends weighted by their impressions; null when no
 * source has one.
 */
export function combineChange(
  parts: readonly (TrendPart | null | undefined)[],
): number | null {
  let total = 0;
  let weights = 0;
  for (const part of parts) {
    if (!part) continue;
    const { change } = part;
    if (change === null || change === undefined || !Number.isFinite(change)) {
      continue;
    }
    const weight = part.weight > 0 ? part.weight : 1;
    total += change * weight;
    weights += weight;
  }
  return weights > 0 ? round(total / weights, 1) : null;
}

export type PositionEntry = {
  position: number | null | undefined;
  impressions: number;
};

const round = (value: number, decimals: number) => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

/**
 * Impression-weighted mean over the entries that carry a position above zero.
 * An entry without impressions counts with weight 1 so a lone position is not
 * dropped. Null when no entry has a position.
 */
export function combinePosition(
  entries: readonly (PositionEntry | null | undefined)[],
): number | null {
  let total = 0;
  let weights = 0;
  for (const entry of entries) {
    if (!entry) continue;
    const { position } = entry;
    if (position === null || position === undefined) continue;
    if (!Number.isFinite(position) || position <= 0) continue;
    const weight = entry.impressions > 0 ? entry.impressions : 1;
    total += position * weight;
    weights += weight;
  }
  return weights > 0 ? total / weights : null;
}

/** Percent with two decimals as the Google lists; 0 without impressions. */
export function ctrOf(clicks: number, impressions: number): number {
  return impressions > 0 ? round((clicks / impressions) * 100, 2) : 0;
}

export function sumMetrics(
  parts: readonly (Metrics | null | undefined)[],
): Metrics {
  let clicks = 0;
  let impressions = 0;
  const present = parts.filter((part): part is Metrics => !!part);
  for (const part of present) {
    clicks += part.clicks;
    impressions += part.impressions;
  }
  return {
    clicks,
    impressions,
    position: combinePosition(present),
  };
}

/** Previous minus current position, one decimal; 0 when either is missing. */
export function changeBetween(
  current: number | null,
  previous: number | null,
): number {
  if (current === null || previous === null) return 0;
  return round(previous - current, 1);
}

const wirePosition = (value: number | null) =>
  value === null ? null : round(value, 2);

const minDate = (a: string | null, b: string | null) =>
  a && b ? (a < b ? a : b) : (a ?? b);
const maxDate = (a: string | null, b: string | null) =>
  a && b ? (a > b ? a : b) : (a ?? b);

/* ── queries ─────────────────────────────────────────────────────────────── */

export type CombinedQueryRow = {
  id: string;
  query: string;
  firstSeenDate: string | null;
  lastSeenDate: string | null;
  isNew?: boolean;
  targetPage: { id: string | null; url: string } | null;
  targetStatus: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
  change: number | null;
  isSynthetic?: boolean;
  /** Only Bing reports the query: it has no Search Console detail page. */
  bingOnly?: boolean;
};

export type BingQueryInput = {
  query: string;
  clicks: number;
  impressions: number;
  impressionPosition: number | null;
  firstSeen: string | null;
  lastSeen: string | null;
};

type BingQueryBucket = Metrics & {
  query: string;
  firstSeen: string | null;
  lastSeen: string | null;
};

function bucketBingQueries(
  rows: readonly BingQueryInput[],
): Map<string, BingQueryBucket> {
  const map = new Map<string, BingQueryBucket>();
  const parts = new Map<string, BingQueryInput[]>();
  for (const row of rows) {
    const key = normalizeProjectKeywordQuery(row.query);
    parts.set(key, [...(parts.get(key) ?? []), row]);
  }
  for (const [key, group] of parts) {
    const sum = sumMetrics(
      group.map((row) => ({
        clicks: row.clicks,
        impressions: row.impressions,
        position: row.impressionPosition,
      })),
    );
    map.set(key, {
      ...sum,
      query: group[0]!.query,
      firstSeen: group.reduce<string | null>(
        (acc, row) => minDate(acc, row.firstSeen),
        null,
      ),
      lastSeen: group.reduce<string | null>(
        (acc, row) => maxDate(acc, row.lastSeen),
        null,
      ),
    });
  }
  return map;
}

export type QueryOnlyBing = Pick<
  CombinedQueryRow,
  | "id"
  | "firstSeenDate"
  | "lastSeenDate"
  | "targetPage"
  | "targetStatus"
  | "bingOnly"
>;

/**
 * Google rows whose queries normalize to one key are one query: figures
 * summed, position and change weighted by impressions.
 */
function collapseGoogleQueries(
  rows: readonly CombinedQueryRow[],
): Map<string, CombinedQueryRow> {
  const groups = new Map<string, CombinedQueryRow[]>();
  for (const row of rows) {
    if (row.isSynthetic) continue;
    const key = normalizeProjectKeywordQuery(row.query);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const out = new Map<string, CombinedQueryRow>();
  for (const [key, group] of groups) {
    const first = group[0]!;
    if (group.length === 1) {
      out.set(key, first);
      continue;
    }
    const sum = sumMetrics(group);
    out.set(key, {
      ...first,
      firstSeenDate: group.reduce<string | null>(
        (acc, row) => minDate(acc, row.firstSeenDate),
        null,
      ),
      lastSeenDate: group.reduce<string | null>(
        (acc, row) => maxDate(acc, row.lastSeenDate),
        null,
      ),
      isNew: group.some((row) => !!row.isNew),
      clicks: sum.clicks,
      impressions: sum.impressions,
      ctr: ctrOf(sum.clicks, sum.impressions),
      position: wirePosition(sum.position),
      change: combineChange(
        group.map((row) => ({ change: row.change, weight: row.impressions })),
      ),
    });
  }
  return out;
}

export function mergeQueryLists(input: {
  /** Google rows; empty for the Bing source. */
  google: readonly CombinedQueryRow[];
  bing: readonly BingQueryInput[];
  /** Bing's 7-day trend per normalized query. */
  bingTrend: ReadonlyMap<string, number>;
  /** Bing holds weeks from before the period. */
  bingHasEarlier: boolean;
  startDate: string;
  describeBingOnly: (query: string, key: string) => QueryOnlyBing;
  cap?: number;
}): CombinedQueryRow[] {
  const bing = bucketBingQueries(input.bing);
  const synthetic = input.google.filter((row) => row.isSynthetic);
  const googleByKey = collapseGoogleQueries(input.google);
  const keys = new Set([...googleByKey.keys(), ...bing.keys()]);
  const rows: CombinedQueryRow[] = [];

  for (const key of keys) {
    const g = googleByKey.get(key) ?? null;
    const b = bing.get(key) ?? null;
    const current = sumMetrics([g, b]);
    const position = wirePosition(current.position);
    const bingNew =
      !!b &&
      input.bingHasEarlier &&
      b.firstSeen !== null &&
      b.firstSeen >= input.startDate;
    const base = g ?? {
      ...input.describeBingOnly(b!.query, key),
      query: b!.query,
    };
    rows.push({
      id: base.id,
      query: base.query,
      firstSeenDate: minDate(
        g?.firstSeenDate ?? null,
        b?.firstSeen ?? base.firstSeenDate,
      ),
      lastSeenDate: maxDate(
        g?.lastSeenDate ?? null,
        b?.lastSeen ?? base.lastSeenDate,
      ),
      isNew: g && b ? !!g.isNew && bingNew : g ? !!g.isNew : bingNew,
      targetPage: base.targetPage,
      targetStatus: base.targetStatus,
      ...("bingOnly" in base && base.bingOnly ? { bingOnly: true } : {}),
      clicks: current.clicks,
      impressions: current.impressions,
      ctr: ctrOf(current.clicks, current.impressions),
      position,
      change:
        combineChange([
          g ? { change: g.change, weight: g.impressions } : null,
          b
            ? { change: input.bingTrend.get(key), weight: b.impressions }
            : null,
        ]) ?? 0,
    });
  }

  return [...rows, ...synthetic]
    .sort((a, b) => b.clicks - a.clicks)
    .slice(0, input.cap ?? COMBINED_QUERY_CAP);
}

/* ── pages ───────────────────────────────────────────────────────────────── */

export type CombinedPageRow = {
  id: string;
  url: string;
  title?: string | null;
  statusCode?: number | null;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
  isNew?: boolean;
  change?: number | null;
  /** A Bing URL that belongs to no page of the project. */
  unmatched?: boolean;
};

export type BingPageInput = {
  url: string;
  /** The project page (canonical identity) the URL belongs to, if any. */
  identity: Pick<
    ProjectPageIdentity,
    "cuid" | "url" | "title" | "statusCode"
  > | null;
  clicks: number;
  impressions: number;
  impressionPosition: number | null;
  firstSeen: string | null;
};

export const pageKeyOf = (url: string) => pageIdentityKey(url) ?? url;

type BingPageBucket = Metrics & {
  url: string;
  identity: BingPageInput["identity"];
  firstSeen: string | null;
};

function bucketBingPages(
  rows: readonly BingPageInput[],
): Map<string, BingPageBucket> {
  const parts = new Map<string, BingPageInput[]>();
  for (const row of rows) {
    const key = pageKeyOf(row.identity?.url ?? row.url);
    parts.set(key, [...(parts.get(key) ?? []), row]);
  }
  const map = new Map<string, BingPageBucket>();
  for (const [key, group] of parts) {
    const sum = sumMetrics(
      group.map((row) => ({
        clicks: row.clicks,
        impressions: row.impressions,
        position: row.impressionPosition,
      })),
    );
    map.set(key, {
      ...sum,
      url: group[0]!.url,
      identity: group.find((row) => row.identity)?.identity ?? null,
      firstSeen: group.reduce<string | null>(
        (acc, row) => minDate(acc, row.firstSeen),
        null,
      ),
    });
  }
  return map;
}

/** Google rows of one page key (URL variants) are one page. */
function collapseGooglePages(
  rows: readonly CombinedPageRow[],
): Map<string, CombinedPageRow> {
  const groups = new Map<string, CombinedPageRow[]>();
  for (const row of rows) {
    const key = pageKeyOf(row.url);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const out = new Map<string, CombinedPageRow>();
  for (const [key, group] of groups) {
    const first = group[0]!;
    if (group.length === 1) {
      out.set(key, first);
      continue;
    }
    const sum = sumMetrics(group);
    out.set(key, {
      ...first,
      isNew: group.some((row) => !!row.isNew),
      clicks: sum.clicks,
      impressions: sum.impressions,
      ctr: ctrOf(sum.clicks, sum.impressions),
      position: wirePosition(sum.position),
      change: combineChange(
        group.map((row) => ({ change: row.change, weight: row.impressions })),
      ),
    });
  }
  return out;
}

export function mergePageLists(input: {
  google: readonly CombinedPageRow[];
  bing: readonly BingPageInput[];
  /** Bing's 7-day trend per page key. */
  bingTrend: ReadonlyMap<string, number>;
  bingHasEarlier: boolean;
  startDate: string;
}): CombinedPageRow[] {
  const bing = bucketBingPages(input.bing);
  const googleByKey = collapseGooglePages(input.google);
  const keys = new Set([...googleByKey.keys(), ...bing.keys()]);
  const rows: CombinedPageRow[] = [];

  for (const key of keys) {
    const g = googleByKey.get(key) ?? null;
    const b = bing.get(key) ?? null;
    const current = sumMetrics([g, b]);
    const position = wirePosition(current.position);
    const bingNew =
      !!b &&
      input.bingHasEarlier &&
      b.firstSeen !== null &&
      b.firstSeen >= input.startDate;
    const figures = {
      clicks: current.clicks,
      impressions: current.impressions,
      ctr: ctrOf(current.clicks, current.impressions),
      position,
      isNew: g && b ? !!g.isNew && bingNew : g ? !!g.isNew : bingNew,
      change:
        combineChange([
          g ? { change: g.change, weight: g.impressions } : null,
          b
            ? { change: input.bingTrend.get(key), weight: b.impressions }
            : null,
        ]) ?? 0,
    };
    if (g) {
      rows.push({
        id: g.id,
        url: g.url,
        ...(g.title !== undefined ? { title: g.title } : {}),
        ...(g.statusCode !== undefined ? { statusCode: g.statusCode } : {}),
        ...figures,
      });
    } else if (b!.identity) {
      rows.push({
        id: b!.identity.cuid,
        url: b!.identity.url,
        title: b!.identity.title ?? null,
        statusCode: b!.identity.statusCode ?? null,
        ...figures,
      });
    } else {
      rows.push({ id: b!.url, url: b!.url, unmatched: true, ...figures });
    }
  }
  return rows.sort((a, b) => b.clicks - a.clicks);
}

/* ── keyword groups ──────────────────────────────────────────────────────── */

export type BingGroupSide = {
  clicks: number;
  impressions: number;
  position: number | null;
  /** Member queries of the group over Google's and Bing's queries. */
  totalMembers: number;
};

/**
 * A group with Bing's share added. `google` is null for the Bing source: the
 * group then carries Bing's figures alone.
 */
export function combineGroup(input: {
  group: KeywordGroupSummary;
  includeGoogle: boolean;
  bing: BingGroupSide | null;
  /** Bing over the compare range, the one the Google group deltas use. */
  bingPrevious: BingGroupSide | null;
  /** Bing's 7-day trend of the group. */
  bingTrend: number | null;
}): KeywordGroupSummary {
  const { group, includeGoogle, bing, bingPrevious, bingTrend } = input;
  const g: Metrics | null = includeGoogle
    ? {
        clicks: group.clicks,
        impressions: group.impressions,
        position: group.position,
      }
    : null;
  const b: Metrics | null = bing
    ? {
        clicks: bing.clicks,
        impressions: bing.impressions,
        position: bing.position,
      }
    : null;
  const current = sumMetrics([g, b]);
  const position = wirePosition(current.position);
  const previousClicks =
    (includeGoogle ? group.clicks - (group.deltaClicks ?? 0) : 0) +
    (bingPrevious?.clicks ?? 0);
  const previousImpressions =
    (includeGoogle ? group.impressions - (group.deltaImpressions ?? 0) : 0) +
    (bingPrevious?.impressions ?? 0);
  const members = Math.max(
    includeGoogle ? group.matchedQueryCount : 0,
    bing?.totalMembers ?? 0,
  );
  return {
    ...group,
    matchedQueryCount: members,
    clicks: current.clicks,
    impressions: current.impressions,
    ctr: ctrOf(current.clicks, current.impressions),
    position,
    change: combineChange([
      includeGoogle
        ? { change: group.change, weight: group.impressions }
        : null,
      bing ? { change: bingTrend, weight: bing.impressions } : null,
    ]),
    deltaClicks: current.clicks - previousClicks,
    deltaImpressions: current.impressions - previousImpressions,
    ...(includeGoogle ? {} : { pageCount: 0, activeKeywordDelta: 0 }),
  };
}

/* ── group detail ────────────────────────────────────────────────────────── */

/** Percent change with one decimal; null without a previous figure. */
export function percentOrNull(
  current: number,
  previous: number,
): number | null {
  return previous > 0
    ? round(((current - previous) / previous) * 100, 1)
    : null;
}

export type MemberInput = {
  id: string;
  query: string;
  google: {
    clicks: number;
    impressions: number;
    position: number | null;
    change: number | null;
  } | null;
  bing: Metrics | null;
  /** Only Bing reports the query. */
  bingOnly?: boolean;
  /** Bing's 7-day trend of the query. */
  bingTrend: number | null;
};

export type CombinedMemberRow = {
  id: string;
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
  change: number | null;
  bingOnly?: boolean;
};

export function combineMember(input: MemberInput): CombinedMemberRow {
  const { google: g, bing: b } = input;
  const current = sumMetrics([g, b]);
  const position = wirePosition(current.position);
  return {
    id: input.id,
    query: input.query,
    clicks: current.clicks,
    impressions: current.impressions,
    ctr: ctrOf(current.clicks, current.impressions),
    position,
    change: combineChange([
      g ? { change: g.change, weight: g.impressions } : null,
      b ? { change: input.bingTrend, weight: b.impressions } : null,
    ]),
    ...(input.bingOnly ? { bingOnly: true } : {}),
  };
}
