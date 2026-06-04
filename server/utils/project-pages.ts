export type DailyProjectPageRow = {
  pageId?: number | null;
  pageUrl: string;
  clicks: number;
  impressions: number;
  position: number;
};

export type ProjectPageIdentity = {
  id: number;
  cuid: string;
  url: string;
  statusCode?: number | null;
};

export type ProjectPageRow = {
  id: string;
  url: string;
  statusCode?: number | null;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

export type ProjectPageHttpStatusDistribution = {
  "2xx": number;
  "3xx": number;
  "4xx": number;
  "5xx": number;
  unknown: number;
};

export type ProjectPageHttpStatusFilter =
  keyof ProjectPageHttpStatusDistribution;

export type ProjectPagesSummary = {
  top10Pages: number;
  totalDiscoveredPages: number;
  httpStatusDistribution: ProjectPageHttpStatusDistribution;
};

const emptyHttpStatusDistribution = (): ProjectPageHttpStatusDistribution => ({
  "2xx": 0,
  "3xx": 0,
  "4xx": 0,
  "5xx": 0,
  unknown: 0,
});

function statusBucket(
  statusCode: number | null | undefined,
): ProjectPageHttpStatusFilter {
  if (typeof statusCode !== "number") return "unknown";
  if (statusCode >= 200 && statusCode < 300) return "2xx";
  if (statusCode >= 300 && statusCode < 400) return "3xx";
  if (statusCode >= 400 && statusCode < 500) return "4xx";
  if (statusCode >= 500 && statusCode < 600) return "5xx";
  return "unknown";
}

export function normalizeProjectPageHttpStatusFilter(
  value: unknown,
): ProjectPageHttpStatusFilter | null {
  if (Array.isArray(value)) return null;

  return value === "2xx" ||
    value === "3xx" ||
    value === "4xx" ||
    value === "5xx" ||
    value === "unknown"
    ? value
    : null;
}

function rootPageKey(value: string): string | null {
  try {
    const url = new URL(value);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";

    if (pathname !== "/") return null;

    return url.host.toLowerCase();
  } catch {
    return null;
  }
}

function isCanonicalRootUrl(value: string) {
  try {
    const url = new URL(value);
    return rootPageKey(value) !== null && url.search === "" && url.hash === "";
  } catch {
    return false;
  }
}

function preferredPageIdentity(
  current: ProjectPageIdentity | undefined,
  candidate: ProjectPageIdentity,
) {
  if (!current) return candidate;

  const candidateIsCanonicalRoot = isCanonicalRootUrl(candidate.url);
  const currentIsCanonicalRoot = isCanonicalRootUrl(current.url);

  if (candidateIsCanonicalRoot !== currentIsCanonicalRoot) {
    return candidateIsCanonicalRoot ? candidate : current;
  }

  return candidate.id < current.id ? candidate : current;
}

export function resolveEquivalentProjectPageIdentities(
  selectedPage: ProjectPageIdentity,
  pageIdentities: ProjectPageIdentity[],
) {
  const key = rootPageKey(selectedPage.url);

  if (!key) return [selectedPage];

  return pageIdentities.filter((page) => rootPageKey(page.url) === key);
}

export function resolveCanonicalProjectPageIdentity(
  selectedPage: ProjectPageIdentity,
  pageIdentities: ProjectPageIdentity[],
) {
  return resolveEquivalentProjectPageIdentities(
    selectedPage,
    pageIdentities,
  ).reduce<ProjectPageIdentity | undefined>(preferredPageIdentity, undefined)!;
}

export function aggregateProjectPages(
  rows: DailyProjectPageRow[],
  pageIdentities: ProjectPageIdentity[],
): ProjectPageRow[] {
  const pageIdentityByUrl = new Map(
    pageIdentities.map((page) => [page.url, page]),
  );
  const pageIdentityById = new Map(
    pageIdentities.map((page) => [page.id, page]),
  );
  const rootPageIdentityByKey = new Map<string, ProjectPageIdentity>();

  for (const page of pageIdentities) {
    const key = rootPageKey(page.url);
    if (!key) continue;

    rootPageIdentityByKey.set(
      key,
      preferredPageIdentity(rootPageIdentityByKey.get(key), page),
    );
  }
  const pageMap = new Map<
    string,
    {
      id: string;
      url: string;
      statusCode?: number | null;
      clicks: number;
      impressions: number;
      weightedPositionTotal: number;
      weightTotal: number;
    }
  >();

  for (const row of rows) {
    const matchedIdentity =
      typeof row.pageId === "number"
        ? (pageIdentityById.get(row.pageId) ??
          pageIdentityByUrl.get(row.pageUrl))
        : pageIdentityByUrl.get(row.pageUrl);
    const rootIdentity = rootPageIdentityByKey.get(
      rootPageKey(row.pageUrl) ?? "",
    );
    const page = rootIdentity ?? matchedIdentity;

    if (!page) continue;

    if (!pageMap.has(page.url)) {
      pageMap.set(page.url, {
        id: page.cuid,
        url: page.url,
        statusCode: page.statusCode,
        clicks: 0,
        impressions: 0,
        weightedPositionTotal: 0,
        weightTotal: 0,
      });
    }

    const bucket = pageMap.get(page.url)!;
    const weight = Math.max(row.impressions || 0, 1);

    bucket.clicks += row.clicks || 0;
    bucket.impressions += row.impressions || 0;
    bucket.weightedPositionTotal += (row.position || 0) * weight;
    bucket.weightTotal += weight;
  }

  return Array.from(pageMap.values())
    .map((bucket) => {
      const page = {
        id: bucket.id,
        url: bucket.url,
        clicks: bucket.clicks,
        impressions: bucket.impressions,
        ctr:
          bucket.impressions > 0
            ? Math.round((bucket.clicks / bucket.impressions) * 100 * 100) / 100
            : 0,
        position:
          bucket.weightTotal > 0
            ? Math.round(
                (bucket.weightedPositionTotal / bucket.weightTotal) * 100,
              ) / 100
            : 0,
      };

      return bucket.statusCode !== undefined
        ? { ...page, statusCode: bucket.statusCode }
        : page;
    })
    .sort((a, b) => b.clicks - a.clicks);
}

export function summarizeProjectPages(
  pages: ProjectPageRow[],
  pageIdentities: ProjectPageIdentity[],
): ProjectPagesSummary {
  const httpStatusDistribution = emptyHttpStatusDistribution();

  for (const page of pageIdentities) {
    httpStatusDistribution[statusBucket(page.statusCode)] += 1;
  }

  return {
    top10Pages: pages.filter((page) => page.position <= 10).length,
    totalDiscoveredPages: pageIdentities.length,
    httpStatusDistribution,
  };
}

export function filterProjectPagesByHttpStatus(
  pages: ProjectPageRow[],
  pageIdentities: ProjectPageIdentity[],
  filter: ProjectPageHttpStatusFilter | null,
): ProjectPageRow[] {
  if (!filter) return pages;

  const matchedPages = pages.filter(
    (page) => statusBucket(page.statusCode) === filter,
  );
  const matchedPageIds = new Set(matchedPages.map((page) => page.id));
  const discoveredPagesWithoutPerformance = pageIdentities
    .filter(
      (page) =>
        statusBucket(page.statusCode) === filter &&
        !matchedPageIds.has(page.cuid),
    )
    .map((page) => ({
      id: page.cuid,
      url: page.url,
      statusCode: page.statusCode,
      clicks: 0,
      impressions: 0,
      ctr: 0,
      position: 0,
    }));

  return [...matchedPages, ...discoveredPagesWithoutPerformance];
}
