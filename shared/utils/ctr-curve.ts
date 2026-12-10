/**
 * Expected organic click-through rate per rank, as fractions.
 *
 * Rounded from aggregated organic CTR studies. A placeholder until RANKH-1
 * adds a per-project curve measured from the project's own Search Console
 * data.
 */
export const DEFAULT_CTR_CURVE: Readonly<Record<number, number>> = {
  1: 0.28,
  2: 0.155,
  3: 0.11,
  4: 0.08,
  5: 0.06,
  6: 0.045,
  7: 0.035,
  8: 0.028,
  9: 0.023,
  10: 0.02,
  11: 0.015,
  12: 0.013,
  13: 0.012,
  14: 0.011,
  15: 0.01,
  16: 0.009,
  17: 0.009,
  18: 0.008,
  19: 0.008,
  20: 0.007,
};

/**
 * Expected CTR at a (fractional) position: rounded to the nearest whole rank,
 * clamped to rank 1 from above, and 0 beyond rank 20.
 */
export function expectedCtr(position: number): number {
  if (!Number.isFinite(position)) return 0;

  const rank = Math.max(1, Math.round(position));

  return DEFAULT_CTR_CURVE[rank] ?? 0;
}
