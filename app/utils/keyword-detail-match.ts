/* Joins the two halves of a keyword: the tracked SERP keyword and the Search
   Console query, matched on the normalised text. */
import type {
  RankHistoryPoint,
  SerpFeatureFlag,
  SerpResultItem,
  SerpSnapshot,
  KeywordCompetitor,
  TrackedKeywordDto,
} from "~~/shared/types/serp-rankings";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";

/**
 * What two spellings of a keyword share: case, spacing and the Unicode form
 * make no difference. Only for comparing here. Stored `normalizedTerm` values
 * come from `normalizeProjectKeywordQuery`, which has to stay as it is.
 */
export const keywordNoteKey = (text: string) =>
  normalizeProjectKeywordQuery(text.normalize("NFC")).normalize("NFC");

/** The notes with a linked keyword of the same key; none without a keyword. */
export function notesForKeyword<T extends { keywords: readonly string[] }>(
  notes: readonly T[],
  keyword: string,
): T[] {
  const wanted = keywordNoteKey(keyword);
  if (!wanted) return [];
  return notes.filter((note) =>
    note.keywords.some((linked) => keywordNoteKey(linked) === wanted),
  );
}

/**
 * Every tracked variant of a keyword text, best default first: active before
 * paused, desktop before mobile, otherwise the order of the list.
 */
export function findTrackedVariants<
  T extends Pick<TrackedKeywordDto, "keyword" | "active" | "device">,
>(tracked: readonly T[], text: string): T[] {
  const wanted = normalizeProjectKeywordQuery(text);
  if (!wanted) return [];
  const score = (row: T) =>
    (row.active ? 0 : 2) + (row.device === "desktop" ? 0 : 1);
  return tracked
    .filter((row) => normalizeProjectKeywordQuery(row.keyword) === wanted)
    .sort((a, b) => score(a) - score(b));
}

export function findGscQuery<T extends { query: string }>(
  queries: readonly T[],
  text: string,
): T | null {
  const wanted = normalizeProjectKeywordQuery(text);
  if (!wanted) return null;
  return (
    queries.find((row) => normalizeProjectKeywordQuery(row.query) === wanted) ??
    null
  );
}

const bareDomain = (domain: string) =>
  domain.replace(/^www\./, "").toLowerCase();

/** The domain itself or one of its subdomains. */
export function isSameSite(
  domain: string | null | undefined,
  site: string,
): boolean {
  if (!domain || !site) return false;
  const value = bareDomain(domain);
  const needle = bareDomain(site);
  return value === needle || value.endsWith(`.${needle}`);
}

/** Every own result on the SERP, one row per URL, best position first. */
export function ownSerpResults(
  items: readonly SerpResultItem[],
  ownDomain: string,
): SerpResultItem[] {
  const byUrl = new Map<string, SerpResultItem>();
  for (const item of [...items].sort((a, b) => a.rank - b.rank)) {
    if (isSameSite(item.domain, ownDomain) && !byUrl.has(item.url)) {
      byUrl.set(item.url, item);
    }
  }
  return [...byUrl.values()];
}

/**
 * Tracked competitors standing above the own result on this SERP. Without an
 * own result every listed competitor stands above it. Null when the project
 * tracks none, so there is nothing to count.
 */
export function competitorsAhead(
  competitors: readonly KeywordCompetitor[],
  ownRank: number | null,
) {
  if (competitors.length === 0) return null;
  const ahead = competitors.filter(
    (competitor) =>
      competitor.rank !== null &&
      (ownRank === null || competitor.rank < ownRank),
  ).length;
  return { ahead, total: competitors.length };
}

/**
 * The competitors worth a line of their own: those with the best rank on the
 * newest day they appear on, newest days first.
 */
export function topHistoryCompetitors(
  history: readonly RankHistoryPoint[],
  limit = 2,
) {
  const latest = new Map<
    string,
    { domain: string; label: string | null; rank: number; date: string }
  >();
  for (const point of history) {
    for (const competitor of point.competitorRanks ?? []) {
      const seen = latest.get(competitor.domain);
      if (seen && seen.date > point.date) continue;
      latest.set(competitor.domain, { ...competitor, date: point.date });
    }
  }
  return [...latest.values()]
    .sort((a, b) => b.date.localeCompare(a.date) || a.rank - b.rank)
    .slice(0, limit);
}

/**
 * The features the own domain stands in, with the block's position on the page.
 * `rank` of an item is its index inside its own block, not a SERP position;
 * `blockRankAbsolute` is the real one, and null means no position is claimed.
 */
export function ownedSerpFeatures(
  snapshot: Pick<
    SerpSnapshot,
    "ownDomain" | "featureItems" | "featureOwnership"
  >,
): Array<[SerpFeatureFlag, number | null]> {
  const byType = new Map<SerpFeatureFlag, number | null>();
  for (const item of snapshot.featureItems) {
    if (snapshot.featureOwnership[item.type] !== "owned") continue;
    if (isSameSite(item.domain, snapshot.ownDomain)) {
      byType.set(item.type, item.blockRankAbsolute);
    }
  }
  return [...byType.entries()];
}
