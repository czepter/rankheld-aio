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

export async function detectInitialSitemapUrl(
  rootUrl: string,
  options: SitemapDetectionOptions = {},
): Promise<string> {
  const baseUrl = normalizeBaseUrl(rootUrl);
  const base = baseUrl.toString().replace(/\/$/, "");
  const fallbackUrl = `${base}/sitemap.xml`;
  const fetcher = options.fetcher ?? fetch;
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
