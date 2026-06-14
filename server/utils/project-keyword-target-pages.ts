import type {
  KeywordTargetPageDto,
  KeywordTargetRankingPage,
  KeywordTargetStatus,
} from "~~/shared/types/keyword-target-pages";

function normalizeUrl(value: string) {
  return value.trim().replace(/\/+$/, "").toLowerCase();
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
  if (pages.length === 0) return null;

  return [...pages].sort((left, right) => {
    const leftPosition =
      typeof left.position === "number" && Number.isFinite(left.position)
        ? left.position
        : Number.POSITIVE_INFINITY;
    const rightPosition =
      typeof right.position === "number" && Number.isFinite(right.position)
        ? right.position
        : Number.POSITIVE_INFINITY;
    if (leftPosition !== rightPosition) return leftPosition - rightPosition;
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
