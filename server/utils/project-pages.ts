export type DailyProjectPageRow = {
  pageId?: number | null;
  pageUrl: string;
  clicks: number;
  impressions: number;
  position: number | null;
};

export type ProjectPageIdentity = {
  id: number;
  cuid: string;
  url: string;
  title?: string | null;
  canonicalUrl?: string | null;
  statusCode?: number | null;
};

export type ProjectPageRow = {
  id: string;
  url: string;
  title?: string | null;
  statusCode?: number | null;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
};

export type DailyProjectPagePerformanceRow = DailyProjectPageRow & {
  recentWeightedPositionTotal?: unknown;
  recentWeightTotal?: unknown;
  previousWeightedPositionTotal?: unknown;
  previousWeightTotal?: unknown;
};

export type ProjectPagePerformanceRow = ProjectPageRow & {
  change: number;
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

function pageIdentityKey(value: string): string | null {
  try {
    const url = new URL(value);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";

    if (pathname !== "/" && (url.search !== "" || url.hash !== "")) {
      return null;
    }

    return `${url.host.toLowerCase()}${pathname}`;
  } catch {
    return null;
  }
}

function canonicalPageIdentityKey(page: ProjectPageIdentity) {
  return (
    (page.canonicalUrl ? pageIdentityKey(page.canonicalUrl) : null) ??
    pageIdentityKey(page.url)
  );
}

function pageEquivalenceKeys(page: ProjectPageIdentity) {
  return new Set(
    [canonicalPageIdentityKey(page), pageIdentityKey(page.url)].filter(
      (key): key is string => Boolean(key),
    ),
  );
}

function isCleanPageUrl(value: string) {
  try {
    const url = new URL(value);
    return (
      pageIdentityKey(value) !== null && url.search === "" && url.hash === ""
    );
  } catch {
    return false;
  }
}

function hasTrailingSlash(value: string) {
  try {
    const url = new URL(value);
    return url.pathname !== "/" && url.pathname.endsWith("/");
  } catch {
    return false;
  }
}

function usesHttps(value: string) {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

function preferredPageIdentity(
  current: ProjectPageIdentity | undefined,
  candidate: ProjectPageIdentity,
) {
  if (!current) return candidate;

  const candidateIsClean = isCleanPageUrl(candidate.url);
  const currentIsClean = isCleanPageUrl(current.url);

  if (candidateIsClean !== currentIsClean) {
    return candidateIsClean ? candidate : current;
  }

  const candidateUsesHttps = usesHttps(candidate.url);
  const currentUsesHttps = usesHttps(current.url);

  if (candidateUsesHttps !== currentUsesHttps) {
    return candidateUsesHttps ? candidate : current;
  }

  const candidateHasTrailingSlash = hasTrailingSlash(candidate.url);
  const currentHasTrailingSlash = hasTrailingSlash(current.url);

  if (candidateHasTrailingSlash !== currentHasTrailingSlash) {
    return candidateHasTrailingSlash ? candidate : current;
  }

  return candidate.id < current.id ? candidate : current;
}

function toNumber(value: unknown): number {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function calculatePosition(
  weightedTotal: number | null,
  weightTotal: number | null,
) {
  if (weightedTotal === null) return null;
  if (weightTotal === null || weightTotal === 0) return null;
  return weightedTotal / weightTotal;
}

function calculatePositionChange(
  recentWeightedPositionTotal: unknown,
  recentWeightTotal: unknown,
  previousWeightedPositionTotal: unknown,
  previousWeightTotal: unknown,
) {
  const recentPosition = calculatePosition(
    toNullableNumber(recentWeightedPositionTotal),
    toNullableNumber(recentWeightTotal),
  );
  const previousPosition = calculatePosition(
    toNullableNumber(previousWeightedPositionTotal),
    toNullableNumber(previousWeightTotal),
  );

  if (recentPosition === null || previousPosition === null) {
    return 0;
  }

  return Math.round((previousPosition - recentPosition) * 10) / 10;
}

export function resolveEquivalentProjectPageIdentities(
  selectedPage: ProjectPageIdentity,
  pageIdentities: ProjectPageIdentity[],
) {
  const selectedKeys = pageEquivalenceKeys(selectedPage);

  if (selectedKeys.size === 0) return [selectedPage];

  return pageIdentities.filter((page) => {
    for (const key of pageEquivalenceKeys(page)) {
      if (selectedKeys.has(key)) return true;
    }

    return false;
  });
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

export function canonicalProjectPageIdentities(
  pageIdentities: ProjectPageIdentity[],
) {
  const seenPageIds = new Set<number>();
  const canonicalPages: ProjectPageIdentity[] = [];

  for (const page of pageIdentities) {
    if (seenPageIds.has(page.id)) continue;

    const variants = resolveEquivalentProjectPageIdentities(
      page,
      pageIdentities,
    );

    for (const variant of variants) {
      seenPageIds.add(variant.id);
    }

    canonicalPages.push(
      variants.reduce<ProjectPageIdentity | undefined>(
        preferredPageIdentity,
        undefined,
      )!,
    );
  }

  return canonicalPages;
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
  const canonicalPageIdentityByKey = new Map<string, ProjectPageIdentity>();

  for (const page of pageIdentities) {
    const key = canonicalPageIdentityKey(page);
    if (!key) continue;

    canonicalPageIdentityByKey.set(
      key,
      preferredPageIdentity(canonicalPageIdentityByKey.get(key), page),
    );
  }
  const pageMap = new Map<
    string,
    {
      id: string;
      url: string;
      title?: string | null;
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
    const canonicalKey =
      matchedIdentity !== undefined
        ? canonicalPageIdentityKey(matchedIdentity)
        : pageIdentityKey(row.pageUrl);
    const canonicalIdentity = canonicalPageIdentityByKey.get(
      canonicalKey ?? "",
    );
    const page = canonicalIdentity ?? matchedIdentity;

    if (!page) continue;

    if (!pageMap.has(page.url)) {
      pageMap.set(page.url, {
        id: page.cuid,
        url: page.url,
        title: page.title,
        statusCode: page.statusCode,
        clicks: 0,
        impressions: 0,
        weightedPositionTotal: 0,
        weightTotal: 0,
      });
    }

    const bucket = pageMap.get(page.url)!;
    const clicks = toNumber(row.clicks);
    const impressions = toNumber(row.impressions);
    const position = toNullableNumber(row.position);
    const weight = Math.max(impressions, 1);

    bucket.clicks += clicks;
    bucket.impressions += impressions;
    if (position !== null) {
      bucket.weightedPositionTotal += position * weight;
      bucket.weightTotal += weight;
    }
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
            : null,
      };

      const withTitle =
        bucket.title !== undefined ? { ...page, title: bucket.title } : page;

      return bucket.statusCode !== undefined
        ? { ...withTitle, statusCode: bucket.statusCode }
        : withTitle;
    })
    .sort((a, b) => b.clicks - a.clicks);
}

export function aggregateProjectPagePerformanceRows(
  rows: DailyProjectPagePerformanceRow[],
  pageIdentities: ProjectPageIdentity[],
): ProjectPagePerformanceRow[] {
  const aggregatedPages = aggregateProjectPages(rows, pageIdentities);
  const trendBuckets = new Map<
    string,
    {
      recentWeightedPositionTotal: number;
      recentWeightTotal: number;
      previousWeightedPositionTotal: number;
      previousWeightTotal: number;
    }
  >();

  const pageIdentityByUrl = new Map(
    pageIdentities.map((page) => [page.url, page]),
  );
  const pageIdentityById = new Map(
    pageIdentities.map((page) => [page.id, page]),
  );

  for (const row of rows) {
    const matchedIdentity =
      typeof row.pageId === "number"
        ? (pageIdentityById.get(row.pageId) ??
          pageIdentityByUrl.get(row.pageUrl))
        : pageIdentityByUrl.get(row.pageUrl);
    if (!matchedIdentity) continue;

    const page = resolveCanonicalProjectPageIdentity(
      matchedIdentity,
      pageIdentities,
    );
    const existing = trendBuckets.get(page.url) ?? {
      recentWeightedPositionTotal: 0,
      recentWeightTotal: 0,
      previousWeightedPositionTotal: 0,
      previousWeightTotal: 0,
    };

    existing.recentWeightedPositionTotal += toNumber(
      row.recentWeightedPositionTotal,
    );
    existing.recentWeightTotal += toNumber(row.recentWeightTotal);
    existing.previousWeightedPositionTotal += toNumber(
      row.previousWeightedPositionTotal,
    );
    existing.previousWeightTotal += toNumber(row.previousWeightTotal);
    trendBuckets.set(page.url, existing);
  }

  return aggregatedPages.map((page) => {
    const bucket = trendBuckets.get(page.url);

    return {
      ...page,
      ctr: page.ctr / 100,
      change: calculatePositionChange(
        bucket?.recentWeightedPositionTotal,
        bucket?.recentWeightTotal,
        bucket?.previousWeightedPositionTotal,
        bucket?.previousWeightTotal,
      ),
    };
  });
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
    top10Pages: pages.filter(
      (page) => typeof page.position === "number" && page.position <= 10,
    ).length,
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
