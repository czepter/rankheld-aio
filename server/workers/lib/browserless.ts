const DEFAULT_BROWSERLESS_URL = "https://api.browserless.io/v1";

/**
 * Client-side abort budget for Lighthouse `/performance` calls.
 *
 * This MUST stay above the Browserless container's own `TIMEOUT` (120000 in
 * the compose files). When the two are equal — both were 30000 — the run
 * races itself: whichever side fires first decides the error, so the same
 * failure surfaced as either "Browserless request timeout" (client abort,
 * no detail) or "Browserless error: 408" (server, with detail). Keeping the
 * client slower means Browserless always answers first and we get the
 * diagnosable form; the client abort is left as a backstop for a hung socket.
 */
export const BROWSERLESS_PERFORMANCE_TIMEOUT_MS = 150_000;

export function browserlessTimeoutMessage(timeoutMs: number): string {
  return `Browserless request timeout (${Math.round(timeoutMs / 1000)}s)`;
}

const ANALYTICS_REJECT_REQUEST_PATTERNS = [
  "/\\/api\\/send(?:[?#].*)?$",
  "/\\/api\\/collect(?:[?#].*)?$",
  "/https?:\\/\\/([^/]+\\.)?google-analytics\\.com\\/(?:analytics|gtag)\\.js(?:[?#].*)?$/",
  "/https?:\\/\\/([^/]+\\.)?google-analytics\\.com\\/(?:g\\/)?collect(?:[?#].*)?$/",
  "/https?:\\/\\/stats\\.g\\.doubleclick\\.net\\/g\\/collect(?:[?#].*)?$/",
  "/https?:\\/\\/([^/]+\\.)?googletagmanager\\.com\\/(?:gtag\\/js|gtm\\.js)(?:[?#].*)?$/",
  "/https?:\\/\\/www\\.googleadservices\\.com\\//",
  "/https?:\\/\\/googleads\\.g\\.doubleclick\\.net\\//",
  "/https?:\\/\\/plausible\\.io\\/api\\/event(?:[?#].*)?$/",
  "/https?:\\/\\/plausible\\.io\\/js\\/script(?:\\.[^/?#]+)?\\.js(?:[?#].*)?$/",
  "/\\/matomo\\.php(?:[?#].*)?$/",
  "/\\/matomo\\.js(?:[?#].*)?$/",
  "/https?:\\/\\/[^/]*(?:posthog\\.com|posthog\\.host)\\/(?:capture|batch|i\\/v0\\/e)(?:[?#].*)?$/",
  "/https?:\\/\\/api\\.segment\\.io\\/v1\\//",
  "/https?:\\/\\/cdn\\.segment\\.com\\//",
  "/https?:\\/\\/api(?:-js)?\\.mixpanel\\.com\\//",
  "/https?:\\/\\/api(?:2|\\.eu)?\\.amplitude\\.com\\//",
  "/https?:\\/\\/[^/]*\\.clarity\\.ms\\//",
  "/https?:\\/\\/[^/]*\\.hotjar\\.com\\//",
  "/https?:\\/\\/[^/]*\\.fullstory\\.com\\//",
  "/https?:\\/\\/[^/]*\\.(?:use)?fathom\\.com\\//",
  "/https?:\\/\\/[^/]*\\.simpleanalytics(?:cdn)?\\.com\\//",
  "/https?:\\/\\/[^/]*\\.cloudflareinsights\\.com\\//",
  "/https?:\\/\\/[^/]*\\.cloudflareinsights\\.com\\/cdn-cgi\\/rum(?:[?#].*)?$/",
  "/https?:\\/\\/[^/]*\\/cdn-cgi\\/zaraz\\//",
  "/https?:\\/\\/[^/]*\\.pirsch\\.io\\//",
];

const ANALYTICS_LIGHTHOUSE_BLOCKED_URL_PATTERNS = [
  "*/api/send*",
  "*/api/collect*",
  "*.google-analytics.com/*",
  "stats.g.doubleclick.net/*",
  "*.googletagmanager.com/*",
  "www.googleadservices.com/*",
  "googleads.g.doubleclick.net/*",
  "plausible.io/api/event*",
  "plausible.io/js/script*.js*",
  "*/matomo.php*",
  "*/matomo.js*",
  "*.posthog.com/*",
  "*.posthog.host/*",
  "api.segment.io/*",
  "cdn.segment.com/*",
  "api.mixpanel.com/*",
  "api-js.mixpanel.com/*",
  "api2.amplitude.com/*",
  "api.eu.amplitude.com/*",
  "*.clarity.ms/*",
  "*.hotjar.com/*",
  "*.fullstory.com/*",
  "*.fathom.com/*",
  "*.usefathom.com/*",
  "*.simpleanalytics.com/*",
  "*.simpleanalyticscdn.com/*",
  "*.cloudflareinsights.com/*",
  "*/cdn-cgi/zaraz/*",
  "*.pirsch.io/*",
];

const BROWSERLESS_GHOST_QUERY = {
  stealth: "true",
  blockAds: "true",
};

type BrowserlessPayload = Record<string, unknown> & {
  rejectRequestPattern?: string[];
};

type LighthouseConfig = {
  extends?: string;
  settings?: {
    blockedUrlPatterns?: string[];
    [key: string]: unknown;
  };
  [key: string]: unknown;
};

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

function getBrowserlessUrl(): string {
  return trimTrailingSlash(
    process.env.BROWSERLESS_URL?.trim() || DEFAULT_BROWSERLESS_URL,
  );
}

function getBrowserlessToken(): string {
  return (
    process.env.BROWSERLESS_TOKEN?.trim() ||
    process.env.BROWSERLESS_API_KEY?.trim() ||
    ""
  );
}

export function isBrowserlessConfigured(): boolean {
  return getBrowserlessToken().length > 0;
}

export function getBrowserlessMissingConfigMessage(): string {
  return "BROWSERLESS_TOKEN or BROWSERLESS_API_KEY not configured";
}

export function createBrowserlessRequest(
  path: `/${string}`,
  query: Record<string, string> = {},
): { url: string; headers: Record<string, string> } {
  const url = new URL(`${getBrowserlessUrl()}${path}`);

  for (const [key, value] of Object.entries(BROWSERLESS_GHOST_QUERY)) {
    url.searchParams.set(key, value);
  }

  for (const [key, value] of Object.entries(query)) {
    url.searchParams.set(key, value);
  }

  const headers: Record<string, string> = {};

  // The token travels in the Authorization header, never as a `?token=` query
  // param. Both browserless v2 (self-hosted) and Browserless Cloud accept the
  // header form, and a token in the URL leaks: full request URLs end up in
  // Sentry breadcrumbs, proxy access logs and error messages. This exact leak
  // put a live self-hosted token into GlitchTip.
  const token = getBrowserlessToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  return {
    url: url.toString(),
    headers,
  };
}

function mergeUniquePatterns(
  existing: string[] | undefined,
  defaults: string[],
) {
  return Array.from(new Set([...(existing ?? []), ...defaults]));
}

export function createBrowserlessContentPayload<T extends BrowserlessPayload>(
  payload: T,
): T & { rejectRequestPattern: string[] } {
  return {
    ...payload,
    rejectRequestPattern: mergeUniquePatterns(
      payload.rejectRequestPattern,
      ANALYTICS_REJECT_REQUEST_PATTERNS,
    ),
  };
}

export function createBrowserlessPerformancePayload(
  url: string,
  config: LighthouseConfig = {},
) {
  const { settings, ...configRest } = config;

  return {
    url,
    config: {
      extends: "lighthouse:default",
      ...configRest,
      settings: {
        ...(settings ?? {}),
        blockedUrlPatterns: mergeUniquePatterns(
          settings?.blockedUrlPatterns,
          ANALYTICS_LIGHTHOUSE_BLOCKED_URL_PATTERNS,
        ),
      },
    },
  };
}

/* ── Lighthouse response parsing ─────────────────────────────────────────── */

export type BrowserlessPerformanceMetrics = {
  /** seconds */
  lcp: number | null;
  /** milliseconds */
  fid: number | null;
  cls: number | null;
  /** milliseconds */
  inp: number | null;
  /** milliseconds */
  ttfb: number | null;
  /** seconds */
  fcp: number | null;
  /** milliseconds */
  si: number | null;
};

export type BrowserlessLighthouseScores = {
  performanceScore: number | null;
  accessibilityScore: number | null;
  bestPracticesScore: number | null;
  seoScore: number | null;
  pwaScore: number | null;
};

const numeric = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

/** Lighthouse reports every timing in milliseconds; the thresholds in
 *  `services/cwv/report.ts` read LCP/FCP in seconds. */
const toSeconds = (ms: number | null) =>
  ms === null ? null : Math.round(ms) / 1000;

/** The first audit of `ids` that carries a numeric value. Audit ids moved
 *  between Lighthouse majors (INP was `experimental-interaction-to-next-paint`
 *  before 11), so each metric names every id it has ever had. */
const auditValue = (
  audits: Record<string, unknown> | undefined,
  ids: string[],
): number | null => {
  for (const id of ids) {
    const value = numeric(asRecord(audits?.[id])?.numericValue);
    if (value !== null) return value;
  }
  return null;
};

/** Category scores come back as 0–1; `cwv_runs.*_score` is an integer 0–100. */
const categoryScore = (
  categories: Record<string, unknown> | undefined,
  id: string,
): number | null => {
  const score = numeric(asRecord(categories?.[id])?.score);
  return score === null ? null : Math.round(score * 100);
};

/**
 * Metrics and Lighthouse scores out of a Browserless `/performance` response.
 *
 * Reads the Lighthouse Result itself (`audits` / `categories`), optionally
 * wrapped in `data`. The previous readers looked for `data.metrics.lcp` and
 * `data.lighthouse.scores.performance` — a shape Browserless does not return,
 * which is why every one of the 7000+ `cwv_runs` rows in production carries
 * NULL in every metric AND every score column while the job reported success.
 *
 * That older shape is still read as a fallback: it costs three lines, and it
 * is the only shape the existing characterization suite can prove anything
 * about.
 */
export function extractBrowserlessPerformance(response: unknown): {
  metrics: BrowserlessPerformanceMetrics;
  scores: BrowserlessLighthouseScores;
} {
  const envelope = asRecord(response);
  const root = asRecord(envelope?.data) ?? envelope;

  const legacyMetrics = asRecord(root?.metrics);
  const legacyScores = asRecord(asRecord(root?.lighthouse)?.scores);

  if (legacyMetrics || legacyScores) {
    return {
      metrics: {
        // `?? null`, not `|| null`: a Core Web Vital of exactly 0 is a real
        // measurement, and the falsy check discarded it.
        lcp: numeric(legacyMetrics?.lcp),
        fid: numeric(legacyMetrics?.fid),
        cls: numeric(legacyMetrics?.cls),
        inp: numeric(legacyMetrics?.inp),
        ttfb: numeric(legacyMetrics?.ttfb),
        fcp: numeric(legacyMetrics?.fcp),
        si: numeric(legacyMetrics?.si),
      },
      scores: {
        performanceScore: numeric(legacyScores?.performance),
        accessibilityScore: numeric(legacyScores?.accessibility),
        bestPracticesScore: numeric(legacyScores?.["best-practices"]),
        seoScore: numeric(legacyScores?.seo),
        pwaScore: numeric(legacyScores?.pwa),
      },
    };
  }

  const audits = asRecord(root?.audits);
  const categories = asRecord(root?.categories);

  return {
    metrics: {
      lcp: toSeconds(auditValue(audits, ["largest-contentful-paint"])),
      fid: auditValue(audits, ["max-potential-fid"]),
      cls: auditValue(audits, ["cumulative-layout-shift"]),
      inp: auditValue(audits, [
        "interaction-to-next-paint",
        "experimental-interaction-to-next-paint",
      ]),
      ttfb: auditValue(audits, ["server-response-time"]),
      fcp: toSeconds(auditValue(audits, ["first-contentful-paint"])),
      si: auditValue(audits, ["speed-index"]),
    },
    scores: {
      performanceScore: categoryScore(categories, "performance"),
      accessibilityScore: categoryScore(categories, "accessibility"),
      bestPracticesScore: categoryScore(categories, "best-practices"),
      seoScore: categoryScore(categories, "seo"),
      pwaScore: categoryScore(categories, "pwa"),
    },
  };
}

/**
 * Whether a response yielded any measurement at all.
 *
 * A run with nothing in it must be recorded as a failure, not as a row of
 * NULLs: `getCwvReport` used to read those NULLs as 0, and 0 scores "good" on
 * all three vitals — a page that was never measured rendered as a perfect one.
 */
export function hasAnyPerformanceMetric(
  metrics: BrowserlessPerformanceMetrics,
): boolean {
  return Object.values(metrics).some((value) => value !== null);
}
