/**
 * Pure rules of the combined Search Performance lists. One row per key over
 * the union of Google and Bing: clicks and impressions are summed, the click
 * rate is derived from the sums, the position is the mean of both sources
 * weighted by impressions, and the change compares the same combined figure
 * of the compare period.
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

/** What a source reported for the compare period. */
export type PreviousSide = {
  impressions: number;
  position: number | null;
};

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
  "id" | "firstSeenDate" | "lastSeenDate" | "targetPage" | "targetStatus"
>;

export function mergeQueryLists(input: {
  /** Google rows; empty for the Bing source. */
  google: readonly CombinedQueryRow[];
  googlePrevious: ReadonlyMap<string, PreviousSide>;
  bing: readonly BingQueryInput[];
  bingPrevious: ReadonlyMap<string, PreviousSide>;
  /** Bing holds weeks from before the period. */
  bingHasEarlier: boolean;
  startDate: string;
  describeBingOnly: (query: string, key: string) => QueryOnlyBing;
  cap?: number;
}): CombinedQueryRow[] {
  const bing = bucketBingQueries(input.bing);
  const synthetic = input.google.filter((row) => row.isSynthetic);
  const googleByKey = new Map<string, CombinedQueryRow>();
  for (const row of input.google) {
    if (row.isSynthetic) continue;
    googleByKey.set(normalizeProjectKeywordQuery(row.query), row);
  }
  const keys = new Set([...googleByKey.keys(), ...bing.keys()]);
  const rows: CombinedQueryRow[] = [];

  for (const key of keys) {
    const g = googleByKey.get(key) ?? null;
    const b = bing.get(key) ?? null;
    const current = sumMetrics([g, b]);
    const position = wirePosition(current.position);
    const previousPosition = combinePosition([
      g ? input.googlePrevious.get(key) : null,
      b ? input.bingPrevious.get(key) : null,
    ]);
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
      clicks: current.clicks,
      impressions: current.impressions,
      ctr: ctrOf(current.clicks, current.impressions),
      position,
      change: changeBetween(position, previousPosition),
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
  change?: number;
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

export function mergePageLists(input: {
  google: readonly CombinedPageRow[];
  googlePrevious: ReadonlyMap<string, PreviousSide>;
  bing: readonly BingPageInput[];
  bingPrevious: ReadonlyMap<string, PreviousSide>;
  bingHasEarlier: boolean;
  startDate: string;
}): CombinedPageRow[] {
  const bing = bucketBingPages(input.bing);
  const googleByKey = new Map<string, CombinedPageRow>();
  for (const row of input.google) googleByKey.set(pageKeyOf(row.url), row);
  const keys = new Set([...googleByKey.keys(), ...bing.keys()]);
  const rows: CombinedPageRow[] = [];

  for (const key of keys) {
    const g = googleByKey.get(key) ?? null;
    const b = bing.get(key) ?? null;
    const current = sumMetrics([g, b]);
    const position = wirePosition(current.position);
    const previousPosition = combinePosition([
      g ? input.googlePrevious.get(key) : null,
      b ? input.bingPrevious.get(key) : null,
    ]);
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
      change: changeBetween(position, previousPosition),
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

/** The Google position of the previous window, from the position and change. */
function previousGooglePosition(group: KeywordGroupSummary): PositionEntry {
  const impressions = Math.max(
    group.impressions - (group.deltaImpressions ?? 0),
    0,
  );
  const position =
    group.position !== null && group.change !== null
      ? group.position + group.change
      : null;
  return { position, impressions };
}

/**
 * A group with Bing's share added. `google` is null for the Bing source: the
 * group then carries Bing's figures alone.
 */
export function combineGroup(input: {
  group: KeywordGroupSummary;
  includeGoogle: boolean;
  bing: BingGroupSide | null;
  bingPrevious: BingGroupSide | null;
}): KeywordGroupSummary {
  const { group, includeGoogle, bing, bingPrevious } = input;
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
  const previousPosition = combinePosition([
    includeGoogle ? previousGooglePosition(group) : null,
    bingPrevious
      ? {
          position: bingPrevious.position,
          impressions: bingPrevious.impressions,
        }
      : null,
  ]);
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
    change:
      previousPosition === null
        ? null
        : changeBetween(position, previousPosition),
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
  bingPrevious: PreviousSide | null;
};

export type CombinedMemberRow = {
  id: string;
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
  change: number | null;
};

export function combineMember(input: MemberInput): CombinedMemberRow {
  const { google: g, bing: b } = input;
  const current = sumMetrics([g, b]);
  const position = wirePosition(current.position);
  const googlePrevious: PositionEntry | null =
    g && g.position !== null && g.change !== null
      ? { position: g.position + g.change, impressions: g.impressions }
      : null;
  const previous = combinePosition([googlePrevious, input.bingPrevious]);
  return {
    id: input.id,
    query: input.query,
    clicks: current.clicks,
    impressions: current.impressions,
    ctr: ctrOf(current.clicks, current.impressions),
    position,
    change:
      previous === null && !g?.change
        ? null
        : changeBetween(position, previous),
  };
}
