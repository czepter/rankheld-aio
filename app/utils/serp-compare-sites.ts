import type {
  KeywordRankingDetail,
  RankHistoryPoint,
} from "~~/shared/types/serp-rankings";
import {
  classifyPresence,
  type SerpPresence,
} from "~~/shared/utils/serp-presence";

/**
 * Display decisions for the similar-sites block. Returns i18n keys and params,
 * never translated text.
 */

export type CompareSitesMessage = {
  key: string;
  params: Record<string, number>;
};

type Placement = {
  /** The block's page position. */
  blockPosition: number | null;
  /** The own spot inside the block. */
  ownPosition: number | null;
};

const NOT_PRESENT = "serp.compareSites.notPresent";

/**
 * Wording for one day or for the latest measurement; null means no block. An
 * unknown position gets its own wording and is never filled in.
 */
export function compareSitesPlacement(
  placement: Placement | null,
): CompareSitesMessage {
  if (!placement) return { key: NOT_PRESENT, params: {} };
  const { blockPosition: block, ownPosition: own } = placement;
  if (own !== null) {
    return block !== null
      ? { key: "serp.compareSites.latest", params: { block, own } }
      : { key: "serp.compareSites.latestUnknownBlock", params: { own } };
  }
  return block !== null
    ? { key: "serp.compareSites.latestAbsent", params: { block } }
    : { key: "serp.compareSites.latestAbsentUnknownBlock", params: {} };
}

// google.<tld>, two-part endings included, with or without a subdomain. Same
// rule the SERP parser uses to recognise redirect links.
const GOOGLE_HOST_RE =
  /(?:^|\.)google\.(?:[a-z]{2,3}|(?:co|com)\.[a-z]{2})\.?$/;

export type CompareSitesLink = { href: string; label: string };

/**
 * A parsed path with its escapes made readable again. decodeURI leaves escaped
 * reserved characters such as `?` and `#` alone, so decoding cannot bring a
 * query or fragment into the label. It throws on a malformed escape; the path
 * then stays as it is.
 */
function readablePath(pathname: string): string {
  try {
    return decodeURI(pathname);
  } catch {
    return pathname;
  }
}

/**
 * The own entry's link: the label drops scheme, query and fragment, the href
 * stays exactly as stored. Null when there is nothing meaningful to show.
 */
export function compareSitesDisplayLink(
  url: string | null,
): CompareSitesLink | null {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  // The value comes from provider data, so only web links become anchors.
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  // An unresolved redirect wrapper keeps its target in the query, so without
  // the query it would read as a meaningless address.
  if (
    GOOGLE_HOST_RE.test(parsed.hostname) &&
    (parsed.pathname === "/goto" || parsed.pathname === "/url")
  ) {
    return null;
  }
  return { href: url, label: `${parsed.host}${readablePath(parsed.pathname)}` };
}

export type CompareSitesTileModel = {
  /** Null while the window holds no measurement: no "0 of 0". */
  period: CompareSitesMessage | null;
  placement: CompareSitesMessage | null;
  link: CompareSitesLink | null;
};

export function compareSitesTile(
  summary: KeywordRankingDetail["compareSites"],
): CompareSitesTileModel {
  const { measuredDays, ownDays, latest } = summary;
  return {
    period:
      measuredDays > 0
        ? {
            key: "serp.compareSites.daysOwned",
            params: { x: ownDays, y: measuredDays },
          }
        : null,
    // Without any measurement in sight, "no block" would be a claim nobody
    // measured.
    placement:
      latest || measuredDays > 0 ? compareSitesPlacement(latest) : null,
    link:
      latest && latest.ownPosition !== null
        ? compareSitesDisplayLink(latest.url)
        : null,
  };
}

export type CompareSitesTrackState = "own" | "without" | "absent";

export type CompareSitesMeasuredSlot = {
  date: string;
  measured: true;
  state: CompareSitesTrackState;
  presence: SerpPresence;
  presenceText: CompareSitesMessage;
  placement: CompareSitesMessage;
};

export type CompareSitesTrackSlot =
  CompareSitesMeasuredSlot | { date: string; measured: false };

function presenceMessage(
  presence: SerpPresence,
  point: RankHistoryPoint,
): CompareSitesMessage {
  const organicRank = point.exactRank;
  /* A list that ended early cannot say the page is not ranking. */
  if (presence === "none" && point.rankUnknown) {
    return point.checkedDepth === null
      ? { key: "serp.compareSites.track.presence.unknownNoDepth", params: {} }
      : {
          key: "serp.compareSites.track.presence.unknown",
          params: { depth: point.checkedDepth },
        };
  }
  if (presence === "block") {
    return { key: "serp.compareSites.inBlock", params: {} };
  }
  return {
    key: `serp.compareSites.track.presence.${presence}`,
    params: organicRank !== null ? { rank: organicRank } : {},
  };
}

function toMeasuredSlot(
  point: RankHistoryPoint,
  onPage: boolean,
): CompareSitesMeasuredSlot {
  const ownPosition = point.compareSitesOwnPosition;
  const presence = classifyPresence(point.exactRank, ownPosition);
  return {
    date: point.date,
    measured: true,
    state: ownPosition !== null ? "own" : onPage ? "without" : "absent",
    presence,
    presenceText: presenceMessage(presence, point),
    placement: compareSitesPlacement(
      onPage
        ? { blockPosition: point.compareSitesBlockPosition, ownPosition }
        : null,
    ),
  };
}

function nextIsoDate(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/**
 * One slot per calendar day from the first to the last measured day. Days
 * without a measurement stay as gaps.
 */
export function buildCompareSitesTrack(
  history: readonly RankHistoryPoint[],
): CompareSitesTrackSlot[] {
  const byDate = new Map<string, CompareSitesMeasuredSlot>();
  for (const point of history) {
    if (point.compareSitesOnPage === null) continue;
    byDate.set(point.date, toMeasuredSlot(point, point.compareSitesOnPage));
  }

  const dates = [...byDate.keys()].sort();
  const first = dates[0];
  const last = dates[dates.length - 1];
  if (!first || !last) return [];

  const slots: CompareSitesTrackSlot[] = [];
  for (let date = first; date <= last; date = nextIsoDate(date)) {
    slots.push(byDate.get(date) ?? { date, measured: false });
  }
  return slots;
}

/**
 * The measured day `step` places from `date`, skipping gaps. Stays put at
 * either end.
 */
export function adjacentMeasuredDate(
  slots: readonly CompareSitesTrackSlot[],
  date: string,
  step: -1 | 1,
): string {
  const dates = slots.filter((slot) => slot.measured).map((slot) => slot.date);
  const index = dates.indexOf(date);
  return index === -1 ? date : (dates[index + step] ?? date);
}
