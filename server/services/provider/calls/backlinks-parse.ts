import { BACKLINK_NEW_LOST_FROM } from "~~/shared/utils/backlink-prices";
import type { BacklinkFigureKey } from "~~/shared/utils/backlink-figures";
import type { BacklinkHistoryPoint } from "~~/shared/types/backlinks";

/**
 * Readers for the backlinks answers. Pure: the gateway stores the raw provider
 * payload and parses it again on every read, so a fix here applies to cached
 * rows too. Every value the provider omits stays `null`; a real 0 stays 0.
 */

export type BacklinkSummaryAnswer = {
  /** The provider answered with a row for the target. */
  found: boolean;
  values: Record<BacklinkFigureKey, number | null>;
};

export type BacklinkHistoryAnswer = {
  found: boolean;
  /** Oldest first, one per month. */
  points: BacklinkHistoryPoint[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function firstResult(payload: unknown): Record<string, unknown> | null {
  if (!isRecord(payload) || !Array.isArray(payload.tasks)) return null;
  for (const task of payload.tasks) {
    if (!isRecord(task) || !Array.isArray(task.result)) continue;
    const entry = task.result.find(isRecord);
    if (entry) return entry;
  }
  return null;
}

/** `summary`: the single row of the target. The target's own spam score sits under `info`. */
export function parseBacklinkSummary(payload: unknown): BacklinkSummaryAnswer {
  const entry = firstResult(payload);
  const info = entry && isRecord(entry.info) ? entry.info : {};
  const read = (value: unknown) => (entry ? num(value) : null);
  return {
    found: entry !== null,
    values: {
      backlinks: read(entry?.backlinks),
      referringDomains: read(entry?.referring_domains),
      referringPages: read(entry?.referring_pages),
      brokenBacklinks: read(entry?.broken_backlinks),
      brokenPages: read(entry?.broken_pages),
      rank: read(entry?.rank),
      backlinksSpamScore: read(entry?.backlinks_spam_score),
      targetSpamScore: read(info.target_spam_score ?? entry?.target_spam_score),
    },
  };
}

const MONTH = /^(\d{4})-(\d{2})/;

/**
 * `history`: one point per month. The provider says its points are monthly but
 * its samples carry both first and last days of a month, so the month is read
 * off the date and, when two items share one, the later date wins. The `new_*`
 * and `lost_*` figures are reported as 0 before May 2021; there they are
 * unknown (`null`), not zero.
 */
export function parseBacklinkHistory(payload: unknown): BacklinkHistoryAnswer {
  const entry = firstResult(payload);
  const items =
    entry && Array.isArray(entry.items) ? entry.items.filter(isRecord) : [];
  const byMonth = new Map<
    string,
    { date: string; item: Record<string, unknown> }
  >();
  for (const item of items) {
    const date = typeof item.date === "string" ? item.date : "";
    const match = MONTH.exec(date);
    if (!match) continue;
    const month = `${match[1]}-${match[2]}`;
    const known = byMonth.get(month);
    if (!known || date > known.date) byMonth.set(month, { date, item });
  }
  const points = [...byMonth.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([month, { date, item }]): BacklinkHistoryPoint => {
      const hasNewLost = month >= BACKLINK_NEW_LOST_FROM;
      const newLost = (value: unknown) => (hasNewLost ? num(value) : null);
      return {
        month,
        date: date.slice(0, 10),
        backlinks: num(item.backlinks),
        referringDomains: num(item.referring_domains),
        newBacklinks: newLost(item.new_backlinks),
        lostBacklinks: newLost(item.lost_backlinks),
        newReferringDomains: newLost(item.new_referring_domains),
        lostReferringDomains: newLost(item.lost_referring_domains),
      };
    });
  return { found: points.length > 0, points };
}
