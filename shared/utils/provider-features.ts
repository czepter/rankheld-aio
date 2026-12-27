/**
 * Feature keys of the provider gateway (ADR-010).
 *
 * Every paid call carries one of these keys. The key decides how long an answer
 * may be reused (`ttlSeconds`) and which budget class a call falls into
 * (`scheduled`: started by a cron, so it may use the last tenth of a limit that
 * ad-hoc requests may not). The ledger, the daily rollups and the admin views
 * group by this key, so a new paid feature adds its key here and nowhere else.
 *
 * `ttlSeconds: 0` means "never cached": the call is measured data (rank
 * tracking, search volume) or a free account call, and reusing an answer would
 * be wrong or pointless.
 */
export type ProviderFeatureDefinition = {
  /** How long a paid answer is served again without a new request. */
  ttlSeconds: number;
  /** Started by a cron (true) or by a user or agent (false). */
  scheduled: boolean;
};

const HOUR = 60 * 60;

export const PROVIDER_FEATURES = {
  /** Nightly SERP tasks. Queue and postback, never a live call. */
  rank_tracking: { ttlSeconds: 0, scheduled: true },
  /** Monthly search-volume refresh. Queue and postback. */
  search_volume: { ttlSeconds: 0, scheduled: true },
  /** Free account calls (balance, reference lists). */
  account: { ttlSeconds: 0, scheduled: false },
  /** "People also ask" lookup an agent starts through MCP. */
  paa_live: { ttlSeconds: 24 * HOUR, scheduled: false },
  /** Keyword research (RANKH-49): ideas, overview, local volume. Results live 24 h. */
  keyword_research: { ttlSeconds: 24 * HOUR, scheduled: false },
  /** Domain research (RANKH-52): overview, ranked keywords, top pages. Results live 12 h. */
  domain_research: { ttlSeconds: 12 * HOUR, scheduled: false },
  /** Competitor discovery and keyword gap (RANKH-53). Results live 12 h. */
  competitor_research: { ttlSeconds: 12 * HOUR, scheduled: false },
  /** Metric refresh of saved and tracked keywords (RANKH-50). Reads through the cache like any other call. */
  keyword_metrics: { ttlSeconds: 24 * HOUR, scheduled: false },
  /**
   * On-demand result page preview (RANKH-51): queued reads of a keyword the
   * project does not track. The TTL is how long a stored preview answers the
   * same request for free; the preview row itself is the cache, not the
   * gateway's response cache.
   */
  serp_preview: { ttlSeconds: 12 * HOUR, scheduled: false },
  /** Backlink overview and tables (RANKH-54, RANKH-55). Results live 6 h. */
  backlinks: { ttlSeconds: 6 * HOUR, scheduled: false },
  /**
   * The own-domain backlink archive (RANKH-54): the cron calls with
   * `cache: "refresh"` so each scheduled run fetches fresh data, and stores
   * the answer for 6 h so the 05:00 UTC domain watch and same-morning UI
   * reads reuse it for free without risking next-day staleness.
   */
  backlink_archive: { ttlSeconds: 6 * HOUR, scheduled: true },
  /**
   * The domain watch (RANKH-88): reads the own domain on a schedule. Shares
   * the 6 h response cache with `backlink_archive` and UI reads so an
   * overlapping morning run does not pay twice for the same endpoints.
   */
  domain_watch: { ttlSeconds: 6 * HOUR, scheduled: true },
  /** AI visibility (RANKH-110): weekly queued answers of AI engines. */
  ai_visibility: { ttlSeconds: 0, scheduled: true },
} as const satisfies Record<string, ProviderFeatureDefinition>;

export type ProviderFeatureKey = keyof typeof PROVIDER_FEATURES;

export const PROVIDER_FEATURE_KEYS = Object.keys(
  PROVIDER_FEATURES,
) as ProviderFeatureKey[];

export function isProviderFeatureKey(
  value: unknown,
): value is ProviderFeatureKey {
  return typeof value === "string" && value in PROVIDER_FEATURES;
}

/** Providers the ledger knows. A second provider adds its name here. */
export const PROVIDERS = ["dataforseo"] as const;
export type ProviderName = (typeof PROVIDERS)[number];
