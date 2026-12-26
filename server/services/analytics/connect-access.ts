/**
 * Who may connect an analytics source (RANKH-111). Core access predicates live
 * in `#server/services/settings/analytics-gate` (Tier 0) so foundation
 * services can read project visibility without depending on `analytics`.
 * Analytics-specific error builders stay here.
 */
import { mayConnectAnalytics } from "#server/services/settings/analytics-gate";

import { analyticsError } from "./errors";

export {
  analyticsAccessOfSource,
  listAnalyticsAccess,
  mayActorConnectAnalytics,
  mayConnectAnalytics,
  type AnalyticsAccess,
} from "#server/services/settings/analytics-gate";

/** The refusal; `data` goes into the error for the adapter to read. */
export function analyticsConnectDisabled(data: Record<string, unknown> = {}) {
  return analyticsError(
    403,
    "analytics_connect_disabled",
    "connectDisabled",
    {},
    data,
  );
}

export async function assertMayConnectAnalytics(
  userId: string,
  data: Record<string, unknown> = {},
): Promise<void> {
  if (!(await mayConnectAnalytics(userId))) {
    throw analyticsConnectDisabled(data);
  }
}
