import type {
  AnalyticsAuth,
  AnalyticsCapabilities,
  AnalyticsHosting,
  AnalyticsSiteSelection,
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

/** How a source reached with a token is addressed and asked. */
export type AnalyticsTokenAccess = {
  /** The hosted service's API; null where every installation has its own. */
  cloudBaseUrl: string | null;
  /** Typed addresses on these hosts mean the hosted service. */
  cloudHosts: readonly string[];
  /** Cut from the end of a typed address. */
  pathSuffixes: readonly string[];
  /** Requests per window and connection. */
  budget: { limit: number; windowSeconds: number };
  /** How long a request waits for its turn before the job backs off. */
  maxWaitSeconds: number;
};

export type AnalyticsSourceDefinition = {
  id: AnalyticsProviderId;
  /** The product name, as shown to the user. */
  name: string;
  auth: AnalyticsAuth;
  hosting: readonly AnalyticsHosting[];
  /** Whether the site is picked from a list or typed, per hosting. */
  siteSelection: Partial<Record<AnalyticsHosting, AnalyticsSiteSelection>>;
  siteIdPattern: RegExp;
  /** The source does not say which time zone a site uses: ask the user. */
  needsTimeZone: boolean;
  /** Whether the live reports exist, beyond the two from the archive. */
  liveReports: boolean;
  /** Which visits count as organic search, to be shown to the user. */
  organicRule: { de: string; en: string };
  tokenAccess: AnalyticsTokenAccess | null;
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
    auth: "oauth",
    hosting: ["cloud"],
    siteSelection: { cloud: "list" },
    siteIdPattern: /^\d{1,20}$/,
    needsTimeZone: false,
    liveReports: true,
    organicRule: {
      de: "Sitzungen der Channel-Gruppe „Organic Search“.",
      en: "Sessions in the channel group Organic Search.",
    },
    tokenAccess: null,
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
    auth: "token",
    hosting: ["cloud", "own"],
    siteSelection: { cloud: "list", own: "list" },
    siteIdPattern: /^\d{1,10}$/,
    needsTimeZone: false,
    liveReports: false,
    organicRule: {
      de: "Besuche mit dem Referrer-Typ Suchmaschine.",
      en: "Visits whose referrer type is search engine.",
    },
    tokenAccess: {
      cloudBaseUrl: null,
      cloudHosts: [],
      pathSuffixes: ["/index.php"],
      budget: { limit: 120, windowSeconds: 60 },
      maxWaitSeconds: 61,
    },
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
    auth: "token",
    hosting: ["cloud", "own"],
    siteSelection: { cloud: "list", own: "typed" },
    siteIdPattern: /^[^\s?#]{1,253}$/,
    needsTimeZone: false,
    liveReports: false,
    organicRule: {
      de: "Besuche im Kanal „Organic Search“.",
      en: "Visits in the channel Organic Search.",
    },
    tokenAccess: {
      cloudBaseUrl: "https://plausible.io",
      cloudHosts: ["plausible.io"],
      pathSuffixes: ["/api"],
      // The hosted service allows 600 an hour for a whole team. The budget is
      // a token bucket: a full one plus its refill is twice the limit.
      budget: { limit: 280, windowSeconds: 3600 },
      maxWaitSeconds: 0,
    },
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
    auth: "token",
    hosting: ["cloud", "own"],
    siteSelection: { cloud: "list", own: "list" },
    siteIdPattern:
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    needsTimeZone: true,
    liveReports: false,
    organicRule: {
      de: "Besuche, deren Referrer eine bekannte Suchmaschine ist. Bezahlte Klicks aus einer Suchmaschine ohne gekennzeichnetes Medium zählen mit.",
      en: "Visits whose referrer is a known search engine. Paid clicks from a search engine that carry no marked medium are counted too.",
    },
    tokenAccess: {
      cloudBaseUrl: "https://api.umami.is/v1",
      cloudHosts: ["api.umami.is", "cloud.umami.is"],
      pathSuffixes: ["/api"],
      // The hosted service allows 50 calls in 15 seconds; half of it, as a
      // full bucket plus its refill is twice the limit.
      budget: { limit: 25, windowSeconds: 15 },
      maxWaitSeconds: 61,
    },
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
