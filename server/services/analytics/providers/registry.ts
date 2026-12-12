import type {
  AnalyticsCapabilities,
  AnalyticsEngagementBasis,
  AnalyticsMetric,
  AnalyticsProviderId,
  MetricCapability,
} from "~~/shared/utils/analytics-sources";
import type { AnalyticsTotals } from "~~/shared/utils/analytics-metrics";

/**
 * What every analytics source can do. The API, the MCP tools and the tests
 * read this one list; nothing else branches on the provider.
 */

export type AnalyticsSourceDefinition = {
  id: AnalyticsProviderId;
  /** The product name, as shown to the user. */
  name: string;
  capabilities: AnalyticsCapabilities;
  engagementBasis: AnalyticsEngagementBasis;
};

const BOTH: MetricCapability = { day: true, landingPage: true };
const DAY_ONLY: MetricCapability = { day: true, landingPage: false };
const NONE: MetricCapability = { day: false, landingPage: false };

export const ANALYTICS_SOURCES: Record<
  AnalyticsProviderId,
  AnalyticsSourceDefinition
> = {
  google: {
    id: "google",
    name: "Google Analytics",
    capabilities: {
      sessions: BOTH,
      activeUsers: BOTH,
      engagedSessions: BOTH,
      keyEvents: BOTH,
      revenue: BOTH,
    },
    engagementBasis: "engaged",
  },
  matomo: {
    id: "matomo",
    name: "Matomo",
    capabilities: {
      sessions: BOTH,
      activeUsers: BOTH,
      engagedSessions: BOTH,
      keyEvents: DAY_ONLY,
      revenue: DAY_ONLY,
    },
    engagementBasis: "bounce",
  },
  plausible: {
    id: "plausible",
    name: "Plausible",
    capabilities: {
      sessions: BOTH,
      activeUsers: BOTH,
      engagedSessions: BOTH,
      keyEvents: NONE,
      revenue: NONE,
    },
    engagementBasis: "bounce",
  },
  umami: {
    id: "umami",
    name: "Umami",
    capabilities: {
      sessions: BOTH,
      activeUsers: BOTH,
      engagedSessions: NONE,
      keyEvents: NONE,
      revenue: NONE,
    },
    engagementBasis: null,
  },
};

export function analyticsSource(
  provider: AnalyticsProviderId,
): AnalyticsSourceDefinition {
  return ANALYTICS_SOURCES[provider];
}

/**
 * A range without a single stored row had no visits: every metric the source
 * measures at that level is 0, every other one stays null.
 */
export function settleTotals(
  stored: AnalyticsTotals & { rows: number },
  provider: AnalyticsProviderId,
  level: keyof MetricCapability,
): AnalyticsTotals {
  const { rows, ...totals } = stored;
  if (rows > 0) return totals;
  const { capabilities } = analyticsSource(provider);
  const zero = (metric: AnalyticsMetric) =>
    capabilities[metric][level] ? 0 : null;
  return {
    sessions: 0,
    activeUsers: 0,
    engagedSessions: zero("engagedSessions"),
    keyEvents: zero("keyEvents"),
    revenue: zero("revenue"),
  };
}
