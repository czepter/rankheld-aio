/**
 * Which pages the URL Inspection API is spent on. Google allows 2000
 * inspections a day and 600 a minute per property; the budget leaves room for
 * a person using Search Console's own inspector, and the spacing keeps a run
 * under the per-minute limit.
 */

export const DAILY_INSPECTION_BUDGET_PER_PROPERTY = 600;
export const REINSPECT_AFTER_DAYS = 3;
/** 150 ms between calls is at most 400 a minute. */
export const MIN_MS_BETWEEN_INSPECTIONS = 150;
/** Impressions that rank pages of equal inspection age. */
export const IMPRESSION_WINDOW_DAYS = 28;
/** A property that rejects this many calls in a row is not worth the rest. */
export const MAX_CONSECUTIVE_INSPECTION_ERRORS = 10;

const DAY_MS = 86_400_000;
/**
 * A run writes its rows minutes after it computed `now`, so a page inspected
 * "3 days ago" was inspected a little less than 3 days before the next run
 * starts. Without slack that next run would miss it and the cycle drifts to 4.
 */
export const REINSPECT_SLACK_MS = 12 * 3_600_000;

/** Whether `pageUrl` is covered by a Search Console property. */
export function urlBelongsToProperty(
  pageUrl: string,
  propertyUrl: string,
): boolean {
  if (propertyUrl.startsWith("sc-domain:")) {
    const domain = propertyUrl.slice("sc-domain:".length).toLowerCase();
    let host: string;
    try {
      host = new URL(pageUrl).hostname.toLowerCase();
    } catch {
      return false;
    }
    return host === domain || host.endsWith(`.${domain}`);
  }
  return pageUrl.startsWith(propertyUrl);
}

export type InspectionCandidate = {
  pageId: number;
  url: string;
  /** Newest inspection of the page, or null when it was never inspected. */
  lastInspectedAt: Date | null;
  impressions28d: number;
};

/**
 * The pages to inspect today, best first: never inspected before inspected,
 * oldest inspection first, then the pages Google shows most. Pages inspected
 * within `REINSPECT_AFTER_DAYS` and pages outside the property are left out.
 */
export function selectInspectionTargets(
  candidates: readonly InspectionCandidate[],
  options: {
    propertyUrl: string;
    now: Date;
    budget?: number;
    reinspectAfterDays?: number;
  },
): InspectionCandidate[] {
  const budget = options.budget ?? DAILY_INSPECTION_BUDGET_PER_PROPERTY;
  const cutoff =
    options.now.getTime() -
    (options.reinspectAfterDays ?? REINSPECT_AFTER_DAYS) * DAY_MS +
    REINSPECT_SLACK_MS;

  return candidates
    .filter(
      (candidate) =>
        urlBelongsToProperty(candidate.url, options.propertyUrl) &&
        (candidate.lastInspectedAt === null ||
          candidate.lastInspectedAt.getTime() <= cutoff),
    )
    .sort((a, b) => {
      const aMs = a.lastInspectedAt?.getTime() ?? -Infinity;
      const bMs = b.lastInspectedAt?.getTime() ?? -Infinity;
      if (aMs !== bMs) return aMs < bMs ? -1 : 1;
      return b.impressions28d - a.impressions28d || a.url.localeCompare(b.url);
    })
    .slice(0, Math.max(budget, 0));
}
