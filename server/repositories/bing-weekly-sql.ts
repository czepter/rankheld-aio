import { sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

/**
 * Aggregate fragments shared by the weekly query and page tables.
 *
 * Bing reports click position as 0 on rows without clicks, and the position
 * columns are null when Bing sent none. So the click position averages over
 * rows with clicks only, weighted by clicks; the impression position averages
 * over rows with impressions only, weighted by impressions. Positions are
 * never combined with Google data.
 */
export type BingWeeklyColumns = {
  clicks: PgColumn;
  impressions: PgColumn;
  avgClickPosition: PgColumn;
  avgImpressionPosition: PgColumn;
};

export type BingWeeklyAggregate = {
  clicks: number;
  impressions: number;
  /** Impression-weighted; null when no row carried one. */
  impressionPosition: number | null;
  /** Click-weighted over rows with clicks; null when there are none. */
  clickPosition: number | null;
};

export function weeklyAggregateFragments(columns: BingWeeklyColumns): {
  clicks: SQL<number>;
  impressions: SQL<number>;
  impressionPosition: SQL<number | null>;
  clickPosition: SQL<number | null>;
  ctr: SQL<number>;
} {
  const clicks = sql<number>`coalesce(sum(${columns.clicks}), 0)::int`;
  const impressions = sql<number>`coalesce(sum(${columns.impressions}), 0)::int`;
  const impressionPosition = sql<
    number | null
  >`(sum(${columns.impressions}::float8 * ${columns.avgImpressionPosition}) filter (where ${columns.impressions} > 0 and ${columns.avgImpressionPosition} is not null and ${columns.avgImpressionPosition} > 0) / nullif(sum(${columns.impressions}) filter (where ${columns.impressions} > 0 and ${columns.avgImpressionPosition} is not null and ${columns.avgImpressionPosition} > 0), 0))::float8`;
  const clickPosition = sql<
    number | null
  >`(sum(${columns.clicks}::float8 * ${columns.avgClickPosition}) filter (where ${columns.clicks} > 0 and ${columns.avgClickPosition} is not null and ${columns.avgClickPosition} > 0) / nullif(sum(${columns.clicks}) filter (where ${columns.clicks} > 0 and ${columns.avgClickPosition} is not null and ${columns.avgClickPosition} > 0), 0))::float8`;
  const ctr = sql<number>`(coalesce(sum(${columns.clicks}), 0)::float8 / nullif(sum(${columns.impressions}), 0))::float8`;
  return { clicks, impressions, impressionPosition, clickPosition, ctr };
}

export type BingWeeklySort =
  "clicks" | "impressions" | "ctr" | "position" | "label";

export type BingWeeklyListOptions = {
  /** Inclusive bounds on the week anchor date (`YYYY-MM-DD`). */
  from: string;
  to: string;
  search?: string;
  sort?: BingWeeklySort;
  direction?: "asc" | "desc";
  limit: number;
  offset: number;
};

export type BingWeeklyTotals = BingWeeklyAggregate & {
  /** Distinct queries or pages with at least one row in the range. */
  distinctKeys: number;
};

/** Rounds a Postgres float for the wire without changing its meaning. */
export function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
