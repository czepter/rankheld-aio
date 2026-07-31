/**
 * Date-window helpers shared by the SERP services that compute their windows
 * from an injected `now: Date` (see server/services/performance/overview.ts's
 * convention). All dates are UTC calendar days, formatted `YYYY-MM-DD`, to
 * match the `date` columns queried against (see gsc-daily-query.repo.ts /
 * serp-ranking.repo.ts).
 */

export function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function subtractDaysIso(date: Date, days: number): string {
  const shifted = new Date(date);
  shifted.setUTCDate(shifted.getUTCDate() - days);
  return toIsoDate(shifted);
}
