import pLimit from "p-limit";

import { checkUrl } from "#server/infra/outbound/url-policy";

import type { LighthouseDevice } from "~~/shared/types/lighthouse";

import { renderPage, type RenderRequest } from "./browser-render";
import { runInLighthouseProcess } from "./lighthouse-process";

const DEFAULT_BROWSERLESS_URL = "https://api.browserless.io/v1";

/**
 * Client-side abort budget for one browser call.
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

/**
 * One browser at a time for the whole worker, renders and Lighthouse runs alike.
 * Production's Browserless runs one session and queues ten: a call that waits
 * there spends its own timeout waiting, and the one after the tenth gets a 429.
 * Waiting here instead costs neither.
 */
const browserSlot = pLimit(1);

/** `signal` ends the wait; once `task` runs, ending it is the task's business. */
function inBrowserSlot<T>(
  signal: AbortSignal | undefined,
  task: () => Promise<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const leave = () => reject(signal?.reason);
    signal?.addEventListener("abort", leave, { once: true });
    browserSlot(async () => {
      signal?.removeEventListener("abort", leave);
      signal?.throwIfAborted();
      return task();
    }).then(resolve, reject);
  });
}

export function browserlessTimeoutMessage(timeoutMs: number): string {
  return `Browserless request timeout (${Math.round(timeoutMs / 1000)}s)`;
}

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

/**
 * What Lighthouse's own desktop preset (`core/config/desktop-config.js`)
 * sets, copied from Lighthouse 13.7.0 so that the worker need not load
 * Lighthouse. Re-read it when the dependency moves a major version.
 */
const DESKTOP_SETTINGS = {
  formFactor: "desktop",
  throttling: {
    rttMs: 40,
    throughputKbps: 10 * 1024,
    cpuSlowdownMultiplier: 1,
    requestLatencyMs: 0,
    downloadThroughputKbps: 0,
    uploadThroughputKbps: 0,
  },
  screenEmulation: {
    mobile: false,
    width: 1350,
    height: 940,
    deviceScaleFactor: 1,
    disabled: false,
  },
  emulatedUserAgent:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
} as const;

/** Mobile is Lighthouse's default; saying so keeps it from being an accident. */
const MOBILE_SETTINGS = { formFactor: "mobile" } as const;

export function createLighthouseConfig(
  config: LighthouseConfig = {},
  device: LighthouseDevice = "mobile",
) {
  const { settings, ...configRest } = config;

  return {
    extends: "lighthouse:default",
    ...configRest,
    settings: {
      ...(device === "desktop" ? DESKTOP_SETTINGS : MOBILE_SETTINGS),
      ...(settings ?? {}),
      blockedUrlPatterns: mergeUniquePatterns(
        settings?.blockedUrlPatterns,
        ANALYTICS_LIGHTHOUSE_BLOCKED_URL_PATTERNS,
      ),
    },
  };
}

/* ── Lighthouse result parsing ─────────────────────────────────────────── */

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
  /** milliseconds, `total-blocking-time` */
  tbt: number | null;
  /** milliseconds, `interactive`; null when Lighthouse no longer reports it */
  tti: number | null;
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
 * Metrics and Lighthouse scores out of a Lighthouse result.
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
        tbt: numeric(legacyMetrics?.tbt),
        tti: numeric(legacyMetrics?.tti),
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
      tbt: auditValue(audits, ["total-blocking-time"]),
      tti: auditValue(audits, ["interactive"]),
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

/* ── Browser calls ───────────────────────────────────────────────────────── */

/**
 * Every Browserless call starts here. The page URL is resolved and judged
 * first, so a refused URL never reaches the browser.
 */
async function assertCallable(pageUrl: string): Promise<void> {
  if (!isBrowserlessConfigured()) {
    throw new Error(getBrowserlessMissingConfigMessage());
  }
  await checkUrl(pageUrl);
}

type BrowserCallOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Called when the call has the browser slot, i.e. when the run starts. */
  onStart?: () => void;
};

function abortSignal(
  { signal, timeoutMs }: BrowserCallOptions,
  fallbackMs: number,
): { signal: AbortSignal; timedOut: () => boolean; clear: () => void } {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), timeoutMs ?? fallbackMs);

  return {
    signal: signal ? AbortSignal.any([timeout.signal, signal]) : timeout.signal,
    timedOut: () => timeout.signal.aborted,
    clear: () => clearTimeout(timer),
  };
}

function timeoutError(
  error: unknown,
  abort: { timedOut: () => boolean },
  signal: AbortSignal | undefined,
  timeoutMs: number,
): unknown {
  const aborted = (error as Error | null)?.name === "AbortError";
  if (abort.timedOut() || (aborted && !signal?.aborted)) {
    return new Error(browserlessTimeoutMessage(timeoutMs), { cause: error });
  }
  return error;
}

/**
 * The DOM after client-side rendering. Every request the page makes is checked
 * before the browser sends it. The timeout starts when the render does.
 */
export async function renderContent(
  url: string,
  options: BrowserCallOptions &
    Pick<RenderRequest, "userAgent" | "mayNavigate"> = {},
): Promise<{ html: string; url?: string }> {
  await assertCallable(url);

  return inBrowserSlot(options.signal, async () => {
    const timeoutMs = options.timeoutMs ?? BROWSERLESS_PERFORMANCE_TIMEOUT_MS;
    const abort = abortSignal(options, timeoutMs);
    const { url: endpoint, headers } = createBrowserlessRequest("/");
    try {
      return await renderPage({
        endpoint: endpoint.replace(/^http/, "ws"),
        headers,
        url,
        signal: abort.signal,
        userAgent: options.userAgent,
        mayNavigate: options.mayNavigate,
      });
    } catch (error) {
      throw timeoutError(error, abort, options.signal, timeoutMs);
    } finally {
      abort.clear();
    }
  });
}

/**
 * The raw Lighthouse result; read it with `extractBrowserlessPerformance`.
 *
 * Lighthouse runs here, not in Browserless, against a browser whose requests
 * are all checked (ADR-011). The timeout starts when the run does.
 */
export async function runLighthouse(
  url: string,
  device: LighthouseDevice = "mobile",
  options: BrowserCallOptions = {},
): Promise<unknown> {
  await assertCallable(url);

  return inBrowserSlot(options.signal, async () => {
    options.onStart?.();
    const timeoutMs = options.timeoutMs ?? BROWSERLESS_PERFORMANCE_TIMEOUT_MS;
    const abort = abortSignal(options, timeoutMs);
    const { url: endpoint, headers } = createBrowserlessRequest("/");
    try {
      return await runInLighthouseProcess(
        {
          endpoint: endpoint.replace(/^http/, "ws"),
          headers,
          url,
          config: createLighthouseConfig({}, device),
        },
        abort.signal,
      );
    } catch (error) {
      throw timeoutError(error, abort, options.signal, timeoutMs);
    } finally {
      abort.clear();
    }
  });
}
