/**
 * Domain figures over time and side by side (RANKH-88, 89): what counts as a
 * notable change, and when a watched domain is read again.
 */

export const DOMAIN_WATCH_INTERVALS = ["off", "weekly", "monthly"] as const;
export type DomainWatchInterval = (typeof DOMAIN_WATCH_INTERVALS)[number];

/** Reads per month, for the monthly cost: five weeks at worst. */
export const DOMAIN_WATCH_RUNS = { off: 0, weekly: 5, monthly: 1 } as const;

/** The own domain and this many competitors at most are read at once. */
export const DOMAIN_COMPARE_MAX_COMPETITORS = 5;

/** A lost link is worth a mail from this rank of the linking domain (0-100). */
export const VALUABLE_LINK_MIN_RANK = 30;
/** Lost or new links read per check. */
export const WATCHED_LINKS_KEPT = 20;

/** Estimated traffic: this share and this many visits less. */
export const TRAFFIC_DROP_SHARE = 0.2;
export const TRAFFIC_DROP_MIN_VISITS = 50;
/** Domain rank (0-100): this many points less. */
export const RANK_DROP_POINTS = 5;

const DAY_MS = 86_400_000;
const DUE_AFTER_DAYS = { weekly: 7, monthly: 30 } as const;

/** `lastDay` is the UTC day (`YYYY-MM-DD`) of the last read, if any. */
export function isDomainWatchDue(
  interval: DomainWatchInterval,
  lastDay: string | null,
  today: string,
): boolean {
  if (interval === "off") return false;
  if (!lastDay) return true;
  const days = (Date.parse(today) - Date.parse(lastDay)) / DAY_MS;
  return days >= DUE_AFTER_DAYS[interval];
}
