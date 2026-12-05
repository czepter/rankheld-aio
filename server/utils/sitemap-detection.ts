import { parseStringPromise } from "xml2js";
import {
  ROBOTS_TXT_MAX_BYTES,
  safeFetch,
  SITEMAP_MAX_BYTES,
} from "#server/infra/outbound/safe-fetch";

export const COMMON_SITEMAP_PATHS = [
  "/sitemap_index.xml",
  "/sitemap-index.xml",
  "/sitemap.xml",
  "/wp-sitemap.xml",
  "/sitemap1.xml",
  "/sitemap.xml.gz",
] as const;

type FetchResult = {
  ok: boolean;
  text: () => Promise<string>;
};

type SitemapDetectionOptions = {
  fetcher?: (url: string, init?: RequestInit) => Promise<FetchResult>;
  timeoutMs?: number;
};

export type DetectedSitemap = {
  url: string;
  sources: string[];
};

type DiscoveredSitemap = {
  url: string;
  isIndex: boolean;
  urlCount: number;
  discoveredFrom: string;
};

type SitemapInspection = {
  isIndex: boolean;
  urlCount: number;
  discoveredSitemaps: DiscoveredSitemap[];
};

function normalizeBaseUrl(rootUrl: string): URL {
  const url = new URL(rootUrl);
  url.pathname = "/";
  url.search = "";
  url.hash = "";
  return url;
}

function resolveSitemapUrl(value: string, rootUrl?: string): string | null {
  try {
    if (rootUrl) {
      return new URL(value, normalizeBaseUrl(rootUrl)).toString();
    }

    return new URL(value).toString();
  } catch {
    return null;
  }
}

export function parseRobotsSitemapUrls(
  robotsText: string,
  rootUrl?: string,
): string[] {
  const urls: string[] = [];

  for (const line of robotsText.split(/\r?\n/)) {
    const match = line.match(/^\s*sitemap\s*:\s*(\S+)\s*$/i);
    if (!match?.[1]) continue;

    const sitemapUrl = resolveSitemapUrl(match[1], rootUrl);
    if (sitemapUrl) urls.push(sitemapUrl);
  }

  return urls;
}

/**
 * Default fetcher for every real (non-test) call in this module. Every URL
 * fetched here (robots.txt, common sitemap candidates, sitemap-index children)
 * is derived from a project's user-supplied `rootUrl`, so it goes through
 * `safeFetch`. Tests inject their own `fetcher`.
 */
async function ssrfSafeFetch(
  url: string,
  init?: RequestInit,
): Promise<FetchResult> {
  const result = await safeFetch(url, {
    signal: init?.signal ?? undefined,
    maxBytes: url.endsWith("/robots.txt")
      ? ROBOTS_TXT_MAX_BYTES
      : SITEMAP_MAX_BYTES,
    readBody: () => true,
  });
  if (result.error) throw new Error(result.error.message);

  const status = result.finalStatus ?? 0;
  return {
    ok: status >= 200 && status <= 299,
    text: async () => result.body?.toString("utf8") ?? "",
  };
}

function commonPathSource(path: string): string {
  return path.replace(/^\/+/, "") || "sitemap.xml";
}

function addDetectedSitemap(
  detected: Map<string, Set<string>>,
  order: string[],
  url: string,
  source: string,
) {
  const existingSources = detected.get(url);

  if (existingSources) {
    existingSources.add(source);
    return;
  }

  detected.set(url, new Set([source]));
  order.push(url);
}

async function fetchWithTimeout(
  url: string,
  fetcher: NonNullable<SitemapDetectionOptions["fetcher"]>,
  timeoutMs: number,
): Promise<FetchResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetcher(url, { signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

async function isReachable(
  url: string,
  fetcher: NonNullable<SitemapDetectionOptions["fetcher"]>,
  timeoutMs: number,
): Promise<boolean> {
  try {
    const response = await fetchWithTimeout(url, fetcher, timeoutMs);
    return response.ok;
  } catch {
    return false;
  }
}

export async function detectSitemapUrls(
  rootUrl: string,
  options: SitemapDetectionOptions = {},
): Promise<DetectedSitemap[]> {
  const baseUrl = normalizeBaseUrl(rootUrl);
  const base = baseUrl.toString().replace(/\/$/, "");
  const fallbackUrl = `${base}/sitemap.xml`;
  const fetcher = options.fetcher ?? ssrfSafeFetch;
  const timeoutMs = options.timeoutMs ?? 5000;
  const detected = new Map<string, Set<string>>();
  const order: string[] = [];

  try {
    const robotsUrl = `${base}/robots.txt`;
    const robotsResponse = await fetchWithTimeout(
      robotsUrl,
      fetcher,
      timeoutMs,
    );

    if (robotsResponse.ok) {
      const robotsText = await robotsResponse.text();
      const robotsSitemaps = parseRobotsSitemapUrls(robotsText, base);

      for (const sitemapUrl of robotsSitemaps) {
        if (await isReachable(sitemapUrl, fetcher, timeoutMs)) {
          addDetectedSitemap(detected, order, sitemapUrl, "robots.txt");
        }
      }
    }
  } catch {
    // Ignore robots.txt errors and continue with common sitemap candidates.
  }

  for (const path of COMMON_SITEMAP_PATHS) {
    const sitemapUrl = `${base}${path}`;
    if (await isReachable(sitemapUrl, fetcher, timeoutMs)) {
      addDetectedSitemap(detected, order, sitemapUrl, commonPathSource(path));
    }
  }

  if (order.length === 0) {
    addDetectedSitemap(detected, order, fallbackUrl, "sitemap.xml");
  }

  return order.map((url) => ({
    url,
    sources: Array.from(detected.get(url) ?? []),
  }));
}

function readLocValues(entries: unknown): string[] {
  const normalizedEntries = Array.isArray(entries) ? entries : [entries];
  const urls: string[] = [];

  for (const entry of normalizedEntries) {
    if (!entry || typeof entry !== "object") continue;
    const loc = (entry as { loc?: unknown }).loc;
    const value = Array.isArray(loc) ? loc[0] : loc;
    if (typeof value === "string" && value.trim()) {
      urls.push(value.trim());
    }
  }

  return urls;
}

function resolveChildSitemapUrl(
  value: string,
  parentSitemapUrl: string,
  rootHostname: string,
): string | null {
  try {
    const url = new URL(value, parentSitemapUrl);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    if (url.hostname !== rootHostname) return null;
    return url.toString();
  } catch {
    return null;
  }
}

async function inspectSitemapUrlInternal(
  sitemapUrl: string,
  fetcher: NonNullable<SitemapDetectionOptions["fetcher"]>,
  timeoutMs: number,
  depth: number,
  maxDepth: number,
  rootHostname: string,
): Promise<SitemapInspection> {
  if (depth >= maxDepth) {
    return { isIndex: false, urlCount: 0, discoveredSitemaps: [] };
  }

  const response = await fetchWithTimeout(sitemapUrl, fetcher, timeoutMs);
  if (!response.ok) {
    return { isIndex: false, urlCount: 0, discoveredSitemaps: [] };
  }

  const parsed = await parseStringPromise(await response.text());
  const sitemapEntries = parsed.sitemapindex?.sitemap;

  if (sitemapEntries) {
    const childSitemapUrls = readLocValues(sitemapEntries)
      .map((childSitemapUrl) =>
        resolveChildSitemapUrl(childSitemapUrl, sitemapUrl, rootHostname),
      )
      .filter((url): url is string => Boolean(url));

    const childInspections = await Promise.all(
      childSitemapUrls.map((childSitemapUrl) =>
        inspectSitemapUrlInternal(
          childSitemapUrl,
          fetcher,
          timeoutMs,
          depth + 1,
          maxDepth,
          rootHostname,
        ),
      ),
    );

    const discoveredSitemaps = childSitemapUrls.flatMap(
      (childSitemapUrl, index) => {
        const inspection = childInspections[index];
        if (!inspection) return [];

        return [
          {
            url: childSitemapUrl,
            isIndex: inspection.isIndex,
            urlCount: inspection.urlCount,
            discoveredFrom: sitemapUrl,
          },
          ...inspection.discoveredSitemaps,
        ];
      },
    );

    return {
      isIndex: true,
      urlCount: childInspections.reduce(
        (total, inspection) => total + inspection.urlCount,
        0,
      ),
      discoveredSitemaps,
    };
  }

  return {
    isIndex: false,
    urlCount: readLocValues(parsed.urlset?.url ?? []).length,
    discoveredSitemaps: [],
  };
}

export async function inspectSitemapUrl(
  sitemapUrl: string,
  options: SitemapDetectionOptions = {},
): Promise<SitemapInspection> {
  const fetcher = options.fetcher ?? ssrfSafeFetch;
  const timeoutMs = options.timeoutMs ?? 5000;

  try {
    const rootHostname = new URL(sitemapUrl).hostname;
    return await inspectSitemapUrlInternal(
      sitemapUrl,
      fetcher,
      timeoutMs,
      0,
      4,
      rootHostname,
    );
  } catch {
    return { isIndex: false, urlCount: 0, discoveredSitemaps: [] };
  }
}

export async function detectInitialSitemapUrl(
  rootUrl: string,
  options: SitemapDetectionOptions = {},
): Promise<string> {
  const baseUrl = normalizeBaseUrl(rootUrl);
  const base = baseUrl.toString().replace(/\/$/, "");
  const fallbackUrl = `${base}/sitemap.xml`;
  const fetcher = options.fetcher ?? ssrfSafeFetch;
  const timeoutMs = options.timeoutMs ?? 5000;

  try {
    const robotsUrl = `${base}/robots.txt`;
    const robotsResponse = await fetchWithTimeout(
      robotsUrl,
      fetcher,
      timeoutMs,
    );

    if (robotsResponse.ok) {
      const robotsText = await robotsResponse.text();
      const robotsSitemaps = parseRobotsSitemapUrls(robotsText, base);

      for (const sitemapUrl of robotsSitemaps) {
        if (await isReachable(sitemapUrl, fetcher, timeoutMs)) {
          return sitemapUrl;
        }
      }
    }
  } catch {
    // Ignore robots.txt errors and continue with common sitemap candidates.
  }

  for (const path of COMMON_SITEMAP_PATHS) {
    const sitemapUrl = `${base}${path}`;
    if (await isReachable(sitemapUrl, fetcher, timeoutMs)) {
      return sitemapUrl;
    }
  }

  return fallbackUrl;
}
