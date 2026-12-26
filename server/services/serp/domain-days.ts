/**
 * The figures of one domain per measured day (RANKH-138). A day on which the
 * domain's position is unknown on any keyword is null: a figure over the other
 * keywords alone would move although nothing moved.
 *
 * Pure.
 */
import type { SerpFrequencyChange } from "~~/shared/utils/serp-fetch-frequency";
import { avgPosition } from "~~/shared/utils/serp-position";
import type { SerpGapReason } from "~~/shared/types/serp-rankings";
import { carryForwardRankings } from "./carry-forward";
import {
  summarizeGapReasons,
  unknownCause,
  type GapMeasurement,
  type UnknownCause,
} from "./gap-reasons";
import { visibilityScore } from "./ranking-shapes";

export type DayRanks = {
  serpKeywordId: number;
  date: string;
  /** Position per domain, null when not ranking; no entry when unknown. */
  ranks: ReadonlyMap<string, number | null>;
  /** How far the list was checked (listCoverage); names a short list's depth. */
  checkedDepth?: number | null;
  /** The day the list was measured on; set on a carried copy. */
  measuredOn?: string;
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

export function buildDomainDays(
  input: Parameters<typeof buildDomainDaysWithGaps>[0],
): Map<string, DomainDay | null> {
  return buildDomainDaysWithGaps(input).days;
}

/**
 * `buildDomainDays` with the reasons of every day that is null (RANKH-160):
 * each comes from the keyword that made the day null, at the same place.
 */
export function buildDomainDaysWithGaps({
  rows,
  measurements,
  units,
  frequencyChanges,
  startDate,
  endDate,
  keywords,
  domain,
}: {
  rows: readonly DayRanks[];
  /** A measurement without a row (failed, empty) leaves its day incomplete. */
  measurements: readonly ({
    serpKeywordId: number;
    date: string;
  } & GapMeasurement)[];
  units: readonly { id: number; fetchFrequency: string }[];
  frequencyChanges: readonly SerpFrequencyChange[];
  startDate: string;
  endDate: string;
  keywords: readonly { serpKeywordId: number; volume: number | null }[];
  domain: string;
}): {
  days: Map<string, DomainDay | null>;
  gaps: Map<string, SerpGapReason[]>;
} {
  // A carried copy keeps the day it was measured on: the reason names it.
  const carried = carryForwardRankings({
    rows: rows.map((row) => ({
      ...row,
      measuredOn: row.measuredOn ?? row.date,
    })),
    measurements: measurements.map((m) => ({
      ...m,
      measuredOn: m.measuredOn ?? m.date,
    })),
    units,
    frequencyChanges,
    startDate,
    endDate,
  });

  const byDate = new Map<string, Map<number, DayRanks>>();
  const dayOf = (date: string) => {
    const day = byDate.get(date) ?? new Map<number, DayRanks>();
    byDate.set(date, day);
    return day;
  };
  for (const row of carried.rows) dayOf(row.date).set(row.serpKeywordId, row);

  const measurementByKey = new Map(
    carried.measurements.map((m) => [`${m.serpKeywordId}|${m.date}`, m]),
  );
  const causes = new Map<string, UnknownCause[]>();
  const unknownOn = (date: string, cause: UnknownCause) =>
    causes.set(date, [...(causes.get(date) ?? []), cause]);
  for (const row of carried.rows) {
    if (row.ranks.has(domain)) continue;
    unknownOn(
      row.date,
      unknownCause({
        date: row.date,
        measurement: measurementByKey.get(`${row.serpKeywordId}|${row.date}`),
        row: {
          measuredOn: row.measuredOn,
          checkedDepth: row.checkedDepth ?? null,
        },
      }),
    );
  }
  for (const measurement of carried.measurements) {
    if (!dayOf(measurement.date).has(measurement.serpKeywordId)) {
      unknownOn(
        measurement.date,
        unknownCause({ date: measurement.date, measurement, row: null }),
      );
    }
  }
  const gaps = new Map(
    [...causes].map(([date, found]) => [date, summarizeGapReasons(found)]),
  );

  const days = new Map<string, DomainDay | null>(
    [...byDate.keys()].sort().map((date) => {
      if (causes.has(date)) return [date, null];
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
  return { days, gaps };
}
