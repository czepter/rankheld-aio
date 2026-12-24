/**
 * The figures of one domain per measured day (RANKH-138). A day on which the
 * domain's position is unknown on any keyword is null: a figure over the other
 * keywords alone would move although nothing moved.
 *
 * Pure.
 */
import type { SerpFrequencyChange } from "~~/shared/utils/serp-fetch-frequency";
import { avgPosition } from "~~/shared/utils/serp-position";
import { carryForwardRankings } from "./carry-forward";
import { visibilityScore } from "./ranking-shapes";

export type DayRanks = {
  serpKeywordId: number;
  date: string;
  /** Position per domain, null when not ranking; no entry when unknown. */
  ranks: ReadonlyMap<string, number | null>;
};

export type DomainDay = {
  visibility: number;
  avgPosition: number | null;
  coveragePct: number;
  /** Keywords the domain ranks for, of `keywordCount` measured on the day. */
  rankedCount: number;
  keywordCount: number;
  /** Position per serp keyword measured on the day. */
  ranks: Map<number, number | null>;
};

export function buildDomainDays({
  rows,
  measurements,
  units,
  frequencyChanges,
  startDate,
  endDate,
  keywords,
  domain,
  carryKnownOnly = false,
}: {
  rows: readonly DayRanks[];
  /** A measurement without a row (failed, empty) leaves its day incomplete. */
  measurements: readonly {
    serpKeywordId: number;
    date: string;
    status: string;
  }[];
  units: readonly { id: number; fetchFrequency: string }[];
  frequencyChanges: readonly SerpFrequencyChange[];
  startDate: string;
  endDate: string;
  keywords: readonly { serpKeywordId: number; volume: number | null }[];
  domain: string;
  /**
   * Carry the last result with a known position over one without, as the daily
   * trend does for the project's own domain.
   */
  carryKnownOnly?: boolean;
}): Map<string, DomainDay | null> {
  const carried = carryForwardRankings({
    rows,
    measurements,
    units,
    frequencyChanges,
    startDate,
    endDate,
    ...(carryKnownOnly
      ? { isSource: (row: DayRanks) => row.ranks.has(domain) }
      : {}),
  });

  const byDate = new Map<string, Map<number, DayRanks>>();
  const dayOf = (date: string) => {
    const day = byDate.get(date) ?? new Map<number, DayRanks>();
    byDate.set(date, day);
    return day;
  };
  for (const row of carried.rows) dayOf(row.date).set(row.serpKeywordId, row);

  const incomplete = new Set(
    carried.rows.filter((row) => !row.ranks.has(domain)).map((row) => row.date),
  );
  for (const measurement of carried.measurements) {
    if (!dayOf(measurement.date).has(measurement.serpKeywordId)) {
      incomplete.add(measurement.date);
    }
  }

  return new Map(
    [...byDate.keys()].sort().map((date) => {
      if (incomplete.has(date)) return [date, null];
      const day = byDate.get(date)!;
      const entries = keywords.flatMap((keyword) => {
        const row = day.get(keyword.serpKeywordId);
        return row
          ? [
              {
                serpKeywordId: keyword.serpKeywordId,
                rank: row.ranks.get(domain) ?? null,
                volume: keyword.volume,
              },
            ]
          : [];
      });
      if (entries.length === 0) return [date, null];
      const ranked = entries.filter((entry) => entry.rank !== null).length;
      return [
        date,
        {
          visibility: visibilityScore(entries).score,
          avgPosition: avgPosition(entries.map((entry) => entry.rank)).value,
          coveragePct: Math.round((ranked / entries.length) * 1000) / 10,
          rankedCount: ranked,
          keywordCount: entries.length,
          ranks: new Map(
            entries.map((entry) => [entry.serpKeywordId, entry.rank]),
          ),
        },
      ];
    }),
  );
}
