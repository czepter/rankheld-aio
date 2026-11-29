/** Below this many finds, the average position rests on too few days to trust. */
const FEW_FINDS_THRESHOLD = 5;

type Translate = (key: string, params?: Record<string, number>) => string;

/**
 * Caption saying how many measured days the average position rests on.
 * Undefined when nothing was measured. At zero finds there is no average to
 * qualify, so the "few finds" hint is left out.
 */
export function serpFoundRateCaption(
  counts: { measuredDays: number; foundDays: number },
  t: Translate,
): string | undefined {
  const { measuredDays, foundDays } = counts;
  if (measuredDays === 0) return undefined;

  const foundRate = t("serp.detail.foundDays", {
    x: foundDays,
    y: measuredDays,
  });
  if (foundDays === 0 || foundDays >= FEW_FINDS_THRESHOLD) return foundRate;

  return `${foundRate} · ${t("serp.detail.fewFinds")}`;
}
