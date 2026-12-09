import type { SitemapListState, SitemapSource } from "~~/shared/types/sitemap";

type SitemapStatus = "ok" | "warn" | "error";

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

export type DetectedSitemapWithInspection = {
  url: string;
  sources: string[];
  inspection: SitemapInspection;
};

export type SitemapDisplayRow = {
  cuid: string;
  url: string;
  isIndex: boolean;
  submitted: string;
  lastRead: string;
  discovered: number;
  indexed: number;
  status: SitemapStatus;
  sources: SitemapSource[];
  state: SitemapListState;
};

type InternalSitemapDisplayRow = Omit<
  SitemapDisplayRow,
  "sources" | "state"
> & {
  sources: Map<string, SitemapSource>;
};

const sourceKey = (source: SitemapSource) =>
  "ref" in source ? `${source.kind}:${source.ref}` : source.kind;

/**
 * Detection names where a sitemap came from as plain strings: "robots.txt"
 * for the file of that name, a path such as "sitemap.xml" for a path it tried.
 */
function sourceFromDetection(source: string): SitemapSource {
  return source === "robots.txt"
    ? { kind: "robots" }
    : { kind: "path", ref: `/${source.replace(/^\/+/, "")}` };
}

const sourceMap = (sources: SitemapSource[]) =>
  new Map(sources.map((source) => [sourceKey(source), source]));

function sitemapSourceName(sitemapUrl: string): string {
  try {
    const pathname = new URL(sitemapUrl).pathname;
    return pathname.split("/").filter(Boolean).pop() ?? sitemapUrl;
  } catch {
    return sitemapUrl;
  }
}

function sitemapStatus(urlCount: number): SitemapStatus {
  return urlCount > 0 ? "ok" : "warn";
}

function upsertRow(
  rowsByUrl: Map<string, InternalSitemapDisplayRow>,
  order: string[],
  row: Omit<InternalSitemapDisplayRow, "sources"> & {
    sources: SitemapSource[];
  },
) {
  const existing = rowsByUrl.get(row.url);

  if (existing) {
    existing.isIndex = existing.isIndex || row.isIndex;
    existing.discovered = Math.max(existing.discovered, row.discovered);
    existing.indexed = Math.max(existing.indexed, row.indexed);
    existing.status = existing.status === "ok" ? "ok" : row.status;

    for (const [key, source] of sourceMap(row.sources)) {
      existing.sources.set(key, source);
    }

    return;
  }

  rowsByUrl.set(row.url, {
    ...row,
    sources: sourceMap(row.sources),
  });
  order.push(row.url);
}

export function buildDetectedSitemapRows(
  detectedSitemaps: DetectedSitemapWithInspection[],
  capturedAt: Date,
  cuidForUrl: (url: string) => string = (url) => url,
): SitemapDisplayRow[] {
  const capturedDate = capturedAt.toISOString().split("T")[0] ?? "";
  const rowsByUrl = new Map<string, InternalSitemapDisplayRow>();
  const order: string[] = [];

  for (const sitemap of detectedSitemaps) {
    upsertRow(rowsByUrl, order, {
      url: sitemap.url,
      cuid: cuidForUrl(sitemap.url),
      isIndex: sitemap.inspection.isIndex,
      submitted: capturedDate,
      lastRead: capturedDate,
      discovered: sitemap.inspection.urlCount,
      indexed: 0,
      status: sitemapStatus(sitemap.inspection.urlCount),
      sources: sitemap.sources.map(sourceFromDetection),
    });

    for (const discoveredSitemap of sitemap.inspection.discoveredSitemaps) {
      upsertRow(rowsByUrl, order, {
        url: discoveredSitemap.url,
        cuid: cuidForUrl(discoveredSitemap.url),
        isIndex: discoveredSitemap.isIndex,
        submitted: capturedDate,
        lastRead: capturedDate,
        discovered: discoveredSitemap.urlCount,
        indexed: 0,
        status: sitemapStatus(discoveredSitemap.urlCount),
        sources: [
          {
            kind: "index",
            ref: sitemapSourceName(discoveredSitemap.discoveredFrom),
          },
        ],
      });
    }
  }

  return order.map((url) => {
    const row = rowsByUrl.get(url)!;
    const { sources, ...displayRow } = row;

    return {
      ...displayRow,
      sources: Array.from(sources.values()),
      state: "active" as const,
    };
  });
}
