// Pure helpers that join the SERP tracking to Striking Distance: which tracked
// keyword belongs to a Search Console query, and how a tracked keyword looks to
// the two Striking Distance views. No DB, no clock of their own.

import type {
  StrikingDistanceSerp,
  StrikingDistanceSerpDevice,
} from "~~/shared/types/striking-distance";
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";

/** What of a tracked keyword the join needs. */
export type TrackedDevice = Pick<
  TrackedKeywordDto,
  | "id"
  | "keyword"
  | "device"
  | "locationCode"
  | "locationName"
  | "languageCode"
  | "position"
  | "previousPosition"
  | "change"
  | "pending"
  | "searchVolume"
  | "rankingUrl"
  | "rankingPage"
  | "fetchFrequency"
  | "lastMeasuredAt"
  | "groupId"
  | "groupName"
  | "active"
>;

/**
 * One keyword in one market (location and language). The unit of the
 * SERP-Keywords tab. Only desktop is tracked, a tracking on another device is
 * not part of a market.
 */
export type TrackedMarket = {
  key: string;
  normalizedKeyword: string;
  keyword: string;
  locationCode: number;
  locationName: string | null;
  languageCode: string;
  groupId: string | null;
  groupName: string | null;
  desktop: TrackedDevice | null;
};

/** The active desktop trackings of a project, grouped by market. */
export function groupTrackedMarkets(
  dtos: readonly TrackedDevice[],
): TrackedMarket[] {
  const markets = new Map<string, TrackedMarket>();

  for (const dto of dtos) {
    if (!dto.active || dto.device !== "desktop") continue;
    const normalizedKeyword = normalizeSerpKeyword(dto.keyword);
    const key = `${normalizedKeyword}|${dto.locationCode}|${dto.languageCode}`;
    const market = markets.get(key) ?? {
      key,
      normalizedKeyword,
      keyword: dto.keyword,
      locationCode: dto.locationCode,
      locationName: dto.locationName,
      languageCode: dto.languageCode,
      groupId: dto.groupId,
      groupName: dto.groupName,
      desktop: null,
    };
    market.desktop = dto;
    market.groupId ??= dto.groupId;
    market.groupName ??= dto.groupName;
    markets.set(key, market);
  }

  return [...markets.values()];
}

/** The position of the market; null when it does not rank. */
export const bestPositionOf = (market: TrackedMarket) =>
  market.desktop?.position ?? null;

/** ISO timestamp of the newest measurement. */
export const lastMeasuredOf = (market: TrackedMarket): string | null =>
  market.desktop?.lastMeasuredAt ?? null;

export const searchVolumeOf = (market: TrackedMarket) =>
  market.desktop?.searchVolume ?? null;

export function toSerpDevice(
  device: TrackedDevice | null,
): StrikingDistanceSerpDevice | null {
  return device
    ? {
        trackedKeywordId: device.id,
        position: device.position,
        previousPosition: device.previousPosition,
        change: device.change,
        pending: device.pending,
      }
    : null;
}

export function toSerp(market: TrackedMarket): StrikingDistanceSerp {
  const { desktop } = market;

  return {
    desktop: toSerpDevice(desktop),
    searchVolume: searchVolumeOf(market),
    rankingUrl: desktop?.position != null ? desktop.rankingUrl : null,
    fetchFrequency: desktop?.fetchFrequency ?? "medium",
    lastMeasuredAt: lastMeasuredOf(market),
  };
}

/**
 * The market a Search Console query belongs to. A text can be tracked in
 * several markets; the most recently measured one wins, then the first.
 */
export function marketsByQuery(
  markets: readonly TrackedMarket[],
): Map<string, TrackedMarket> {
  const byQuery = new Map<string, TrackedMarket>();

  for (const market of markets) {
    const known = byQuery.get(market.normalizedKeyword);
    if (!known || prefers(market, known)) {
      byQuery.set(market.normalizedKeyword, market);
    }
  }

  return byQuery;
}

function prefers(candidate: TrackedMarket, known: TrackedMarket): boolean {
  const left = lastMeasuredOf(candidate) ?? "";
  const right = lastMeasuredOf(known) ?? "";
  return left > right;
}

/**
 * Positions over the days given, oldest first. `ranks` is
 * the own rank per measured day of one tracking, newest first, as read from
 * the rankings.
 */
export function trendOf(
  ranksNewestFirst: readonly { date: string; rank: number | null }[],
  sinceDate: string,
): (number | null)[] {
  return ranksNewestFirst
    .filter((day) => day.date >= sinceDate)
    .map((day) => day.rank)
    .reverse();
}
