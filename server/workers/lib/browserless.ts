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
