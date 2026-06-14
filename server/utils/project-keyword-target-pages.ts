import type {
  KeywordTargetPageDto,
  KeywordTargetRankingPage,
  KeywordTargetStatus,
} from "~~/shared/types/keyword-target-pages";

function normalizeUrl(value: string) {
  return value.trim().replace(/\/+$/, "");
}

type RankedKeywordTargetPage = KeywordTargetRankingPage & { position: number };

function hasFinitePosition(
  page: KeywordTargetRankingPage,
): page is RankedKeywordTargetPage {
  return typeof page.position === "number" && Number.isFinite(page.position);
}

export function isTargetPageRow(
  row: Pick<KeywordTargetRankingPage, "id" | "url">,
  targetPage: KeywordTargetPageDto | null,
) {
  if (!targetPage) return false;
  if (row.id && targetPage.id) return row.id === targetPage.id;
  return normalizeUrl(row.url) === normalizeUrl(targetPage.url);
}

export function bestRankingPageForTargetStatus(
  pages: KeywordTargetRankingPage[],
) {
  const rankedPages = pages.filter(hasFinitePosition);
  if (rankedPages.length === 0) return null;

  return [...rankedPages].sort((left, right) => {
    if (left.position !== right.position) return left.position - right.position;
    return (
      (right.impressions ?? 0) - (left.impressions ?? 0) ||
      (right.clicks ?? 0) - (left.clicks ?? 0)
    );
  })[0]!;
}

export function computeKeywordTargetStatus(
  targetPage: KeywordTargetPageDto | null,
  rankingPages: KeywordTargetRankingPage[],
): KeywordTargetStatus {
  if (!targetPage) return "unset";
  const bestPage = bestRankingPageForTargetStatus(rankingPages);
  if (!bestPage) return "mismatch";
  return isTargetPageRow(bestPage, targetPage) ? "ok" : "mismatch";
}
