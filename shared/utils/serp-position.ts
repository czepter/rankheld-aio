/**
 * Shared "average of ranked-only keywords" util, replacing 5 divergent
 * inline formulas that agreed on semantics (mean over ranked keywords only —
 * unranked/pending excluded from both sides, matching the Ahrefs/SEMrush
 * convention) but disagreed on rounding (1 vs 2 decimals). Standardizes on 1
 * decimal. Also returns the ranked/total split so every caller can pair the
 * average with a visible coverage fraction instead of showing a number that
 * silently excludes some keywords.
 */
export type AvgPositionResult = {
  value: number | null;
  rankedCount: number;
  totalCount: number;
};

export function avgPosition(
  ranks: readonly (number | null | undefined)[],
  decimals = 1,
): AvgPositionResult {
  const ranked = ranks.filter(
    (r): r is number => typeof r === "number",
  );
  const factor = 10 ** decimals;
  return {
    value:
      ranked.length > 0
        ? Math.round(
            (ranked.reduce((sum, r) => sum + r, 0) / ranked.length) * factor,
          ) / factor
        : null,
    rankedCount: ranked.length,
    totalCount: ranks.length,
  };
}
