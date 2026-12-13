// Pure helpers that join the SERP tracking to Striking Distance: which tracked
// keyword belongs to a Search Console query, and how a tracked keyword looks to
// the two Striking Distance views. No DB, no clock of their own.

import type {
  StrikingDistanceSerp,
  StrikingDistanceSerpDevice,
} from "~~/shared/types/striking-distance";
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";
import { bestSerpPosition } from "~~/shared/utils/serp-keyword-score";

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
 * One keyword in one market (location and language), with the devices the
 * project tracks it on. The unit of the SERP-Keywords tab.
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
  mobile: TrackedDevice | null;
};

/** The active trackings of a project, desktop and mobile of one market together. */
export function groupTrackedMarkets(
  dtos: readonly TrackedDevice[],
): TrackedMarket[] {
  const markets = new Map<string, TrackedMarket>();

  for (const dto of dtos) {
    if (!dto.active) continue;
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
      mobile: null,
    };
    market[dto.device] = dto;
    market.groupId ??= dto.groupId;
    market.groupName ??= dto.groupName;
    markets.set(key, market);
  }

  return [...markets.values()];
}

const devices = (market: TrackedMarket) =>
  [market.desktop, market.mobile].filter(
    (device): device is TrackedDevice => device !== null,
  );

/** The better of the two tracked positions; null when none ranks. */
export const bestPositionOf = (market: TrackedMarket) =>
  bestSerpPosition(
    market.desktop?.position ?? null,
    market.mobile?.position ?? null,
  );

/** The device that holds the best position; desktop on a tie. */
export function bestDeviceOf(market: TrackedMarket): TrackedDevice | null {
  const { desktop, mobile } = market;
  if (desktop?.position != null && mobile?.position != null) {
    return mobile.position < desktop.position ? mobile : desktop;
  }
  if (desktop?.position != null) return desktop;
  if (mobile?.position != null) return mobile;
  return desktop ?? mobile;
}

/** ISO timestamp of the newest measurement of either device. */
export function lastMeasuredOf(market: TrackedMarket): string | null {
  const stamps = devices(market)
    .map((device) => device.lastMeasuredAt)
    .filter((stamp): stamp is string => stamp !== null);
  return stamps.length === 0 ? null : stamps.reduce((a, b) => (a > b ? a : b));
}

export const searchVolumeOf = (market: TrackedMarket) =>
  devices(market)
    .map((device) => device.searchVolume)
    .find((volume) => volume !== null) ?? null;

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
  const best = bestDeviceOf(market);

  return {
    desktop: toSerpDevice(market.desktop),
    mobile: toSerpDevice(market.mobile),
    searchVolume: searchVolumeOf(market),
    rankingUrl: best?.position != null ? best.rankingUrl : null,
    fetchFrequency: best?.fetchFrequency ?? "medium",
    lastMeasuredAt: lastMeasuredOf(market),
  };
}

/**
 * The market a Search Console query belongs to. A text can be tracked in
 * several markets; the most recently measured one wins, then the one tracked
 * on more devices, then the first.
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
  if (left !== right) return left > right;
  return devices(candidate).length > devices(known).length;
}

/**
 * Positions of the better device over the days given, oldest first. `ranks` is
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
