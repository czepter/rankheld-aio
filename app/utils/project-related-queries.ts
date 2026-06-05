export type RelatedProjectQueryRow = {
  id: string;
  query: string;
  targetPage: {
    id: string | null;
    url: string;
  } | null;
  clicks: number;
  impressions: number;
  position: number | null;
};

type RelatedProjectQueryOptions = {
  limit?: number;
};

const DEFAULT_LIMIT = 5;
const MIN_TOKEN_LENGTH = 3;
const STOP_WORDS = new Set([
  "and",
  "der",
  "die",
  "das",
  "den",
  "dem",
  "des",
  "ein",
  "eine",
  "einer",
  "eines",
  "for",
  "fur",
  "mit",
  "the",
  "und",
  "von",
]);

export function getRelatedProjectQueries<T extends RelatedProjectQueryRow>(
  currentQuery: T | null,
  candidates: T[],
  options: RelatedProjectQueryOptions = {},
) {
  if (!currentQuery) return [];

  const currentNormalizedQuery = normalizeQueryText(currentQuery.query);
  const currentTokens = tokenizeQuery(currentQuery.query);
  const limit = options.limit ?? DEFAULT_LIMIT;

  return candidates
    .filter((candidate) => {
      if (candidate.id && candidate.id === currentQuery.id) return false;
      return normalizeQueryText(candidate.query) !== currentNormalizedQuery;
    })
    .map((candidate) => ({
      candidate,
      score: scoreRelatedQuery(currentQuery, currentTokens, candidate),
    }))
    .filter((result) => result.score.relevance > 0)
    .sort((a, b) => compareRelatedQueryScores(a.score, b.score))
    .slice(0, limit)
    .map((result) => result.candidate);
}

function scoreRelatedQuery<T extends RelatedProjectQueryRow>(
  currentQuery: T,
  currentTokens: Set<string>,
  candidate: T,
) {
  const sameTargetPage = hasSameTargetPage(
    currentQuery.targetPage,
    candidate.targetPage,
  )
    ? 1
    : 0;
  const tokenOverlap = calculateTokenOverlap(
    currentTokens,
    tokenizeQuery(candidate.query),
  );

  return {
    relevance: sameTargetPage * 100 + tokenOverlap * 25,
    impressions: candidate.impressions,
    clicks: candidate.clicks,
    position: candidate.position,
  };
}

function compareRelatedQueryScores(
  a: ReturnType<typeof scoreRelatedQuery>,
  b: ReturnType<typeof scoreRelatedQuery>,
) {
  const relevanceComparison = b.relevance - a.relevance;
  if (relevanceComparison !== 0) return relevanceComparison;

  const impressionsComparison = b.impressions - a.impressions;
  if (impressionsComparison !== 0) return impressionsComparison;

  const clicksComparison = b.clicks - a.clicks;
  if (clicksComparison !== 0) return clicksComparison;

  const aPosition =
    typeof a.position === "number" ? a.position : Number.POSITIVE_INFINITY;
  const bPosition =
    typeof b.position === "number" ? b.position : Number.POSITIVE_INFINITY;

  return aPosition - bPosition;
}

function hasSameTargetPage(
  a: RelatedProjectQueryRow["targetPage"],
  b: RelatedProjectQueryRow["targetPage"],
) {
  if (!a || !b) return false;

  if (a.id && b.id && a.id === b.id) return true;

  return normalizeUrl(a.url) === normalizeUrl(b.url);
}

function calculateTokenOverlap(a: Set<string>, b: Set<string>) {
  if (a.size === 0 || b.size === 0) return 0;

  let shared = 0;
  for (const token of b) {
    if (a.has(token)) shared += 1;
  }

  return shared / Math.max(a.size, b.size);
}

function tokenizeQuery(query: string) {
  return new Set(
    normalizeQueryText(query)
      .split(" ")
      .filter(
        (token) =>
          token.length >= MIN_TOKEN_LENGTH && !STOP_WORDS.has(token),
      ),
  );
}

function normalizeQueryText(query: string) {
  return query
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase("und")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function normalizeUrl(url: string) {
  return url.trim().replace(/\/+$/, "");
}
