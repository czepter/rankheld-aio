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
  /**
   * ADDITIVE (spec 6.3 finding 2). GSC rows this response could not attribute
   * to any page, and therefore left out of `pages` entirely. Zero is the
   * normal case; anything else means the numbers above are lower than the
   * property's real traffic. See `summarizeUnattributedProjectPageRows`.
   */
  unattributed: UnattributedProjectPageRows;
};

export const emptyUnattributedProjectPageRows =
  (): UnattributedProjectPageRows => ({ rows: 0, clicks: 0, impressions: 0 });

const emptyHttpStatusDistribution = (): ProjectPageHttpStatusDistribution => ({
  "2xx": 0,
  "3xx": 0,
  "4xx": 0,
  "5xx": 0,
  unknown: 0,
});

export function statusBucket(
  statusCode: number | null | undefined,
): ProjectPageHttpStatusFilter {
  if (typeof statusCode !== "number") return "unknown";
  if (statusCode >= 200 && statusCode < 300) return "2xx";
  if (statusCode >= 300 && statusCode < 400) return "3xx";
  if (statusCode >= 400 && statusCode < 500) return "4xx";
  if (statusCode >= 500 && statusCode < 600) return "5xx";
  return "unknown";
}

/**
 * "pages" is the bridge entity connecting GSC, CWV, and SERP tracking — this
 * classifies a page's real-world lifecycle state on top of it, without
 * forking a parallel page concept. "existing" rescues a non-2xx status via a
 * live sitemap-membership signal (the page may still resolve, just not via
 * the last crawl); "pending" is the not-yet-confirmed case (never crawled,
 * no sitemap signal either) and is deliberately distinct from "virtual"
 * (crawled and confirmed dead: 4xx/5xx). "redirected" is a working 3xx that no
 * live sitemap lists: the URL answers, it just hands the visitor elsewhere, so
 * it is neither unreachable nor a page in its own right. A listed 3xx stays
 * "existing". Only "existing" pages are offered in page-picker dropdowns.
 */
export type ProjectPageLifecycleState =
  "existing" | "pending" | "redirected" | "virtual";

export function classifyProjectPageLifecycle(
  statusCode: number | null | undefined,
  hasLiveSitemapMembership: boolean,
): ProjectPageLifecycleState {
  const bucket = statusBucket(statusCode);
  if (bucket === "2xx" || hasLiveSitemapMembership) return "existing";
  if (bucket === "unknown") return "pending";
  if (bucket === "3xx") return "redirected";
  return "virtual";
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

type ParsedPageUrl = {
  identityKey: string | null;
  rankBits: number;
};

function parsePageUrl(value: string): ParsedPageUrl {
  try {
    const url = new URL(value);
    const isClean = url.search === "" && url.hash === "";
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    const identityKey =
      pathname !== "/" && !isClean
        ? null
        : `${url.host.toLowerCase()}${pathname}`;
    const usesHttps = url.protocol === "https:";
    const hasTrailingSlash = url.pathname !== "/" && url.pathname.endsWith("/");
    const rankBits =
      (isClean ? 4 : 0) | (usesHttps ? 2 : 0) | (hasTrailingSlash ? 1 : 0);

    return { identityKey, rankBits };
  } catch {
    return { identityKey: null, rankBits: 0 };
  }
}

export function pageIdentityKey(value: string): string | null {
  return parsePageUrl(value).identityKey;
}

export type SitemapState = "listed" | "redirect-target-listed" | "missing";

/** The identity keys of a set of live sitemap URLs. */
export function sitemapIdentityKeys(urls: Iterable<string>): Set<string> {
  const keys = new Set<string>();
  for (const url of urls) {
    const key = pageIdentityKey(url);
    if (key) keys.add(key);
  }
  return keys;
}

/**
 * A redirect is never supposed to be in a sitemap; what counts is whether the
 * URL it leads to is. `liveKeys` are the identity keys of the live sitemap
 * URLs, so a target listed with or without a trailing slash still matches.
 */
export function classifySitemapState(
  page: {
    url: string;
    statusCode: number | null | undefined;
    finalUrl?: string | null;
  },
  liveUrls: ReadonlySet<string>,
  liveKeys: ReadonlySet<string>,
): SitemapState {
  if (liveUrls.has(page.url)) return "listed";
  if (statusBucket(page.statusCode) !== "3xx") return "missing";
  if (!page.finalUrl || page.finalUrl === page.url) return "missing";

  const key = pageIdentityKey(page.finalUrl);
  return key && liveKeys.has(key) ? "redirect-target-listed" : "missing";
}

function canonicalPageIdentityKey(page: ProjectPageIdentity) {
  return (
    (page.canonicalUrl ? pageIdentityKey(page.canonicalUrl) : null) ??
    pageIdentityKey(page.url)
  );
}

function pageEquivalenceKeysList(page: ProjectPageIdentity): string[] {
  const urlKey = pageIdentityKey(page.url);
  const canonicalKey =
    (page.canonicalUrl
      ? page.canonicalUrl === page.url
        ? urlKey
        : pageIdentityKey(page.canonicalUrl)
      : null) ?? urlKey;

  if (!canonicalKey) return [];
  return urlKey && urlKey !== canonicalKey
    ? [canonicalKey, urlKey]
    : [canonicalKey];
}

function pageEquivalenceKeys(page: ProjectPageIdentity) {
  return new Set(pageEquivalenceKeysList(page));
}

export function preferredPageIdentity<T extends ProjectPageIdentity>(
  current: T | undefined,
  candidate: T,
): T {
  if (!current) return candidate;

  const candidateRank = parsePageUrl(candidate.url).rankBits;
  const currentRank = parsePageUrl(current.url).rankBits;

  if (candidateRank !== currentRank) {
    return candidateRank > currentRank ? candidate : current;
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

type IndexedPageEntry<T extends ProjectPageIdentity> = {
  page: T;
  index: number;
  rankBits: number;
  keys: readonly string[];
};

function preferIndexedEntry<T extends ProjectPageIdentity>(
  current: IndexedPageEntry<T> | undefined,
  candidate: IndexedPageEntry<T>,
): IndexedPageEntry<T> {
  if (!current) return candidate;
  if (candidate.rankBits !== current.rankBits) {
    return candidate.rankBits > current.rankBits ? candidate : current;
  }
  if (candidate.page.id !== current.page.id) {
    return candidate.page.id < current.page.id ? candidate : current;
  }
  return candidate.index < current.index ? candidate : current;
}

export type ProjectPageCanonicalResolver<
  T extends ProjectPageIdentity = ProjectPageIdentity,
> = {
  resolveEquivalent: (selectedPage: T) => T[];
  resolveCanonical: (selectedPage: T) => T;
  canonicalPages: () => T[];
};

/**
 * Pre-indexes `pageIdentities` by equivalence key and precomputes the
 * `preferredPageIdentity` winner per key in O(N), turning repeated
 * `resolveEquivalent`, `resolveCanonical`, and `canonicalPages` lookups from
 * O(N) each into O(1) (or O(|variants|)) while preserving exact 1-hop
 * key-overlap semantics and `(isClean, usesHttps, hasTrailingSlash, -id)`
 * tie-breaking order.
 */
export function createProjectPageCanonicalResolver<
  T extends ProjectPageIdentity,
>(pageIdentities: readonly T[]): ProjectPageCanonicalResolver<T> {
  const entries: IndexedPageEntry<T>[] = new Array(pageIdentities.length);
  const entryByPageRef = new Map<T, IndexedPageEntry<T>>();
  const pagesByKey = new Map<string, IndexedPageEntry<T>[]>();
  const bestByKey = new Map<string, IndexedPageEntry<T>>();

  for (let index = 0; index < pageIdentities.length; index++) {
    const page = pageIdentities[index]!;
    const parsedUrl = parsePageUrl(page.url);
    const urlKey = parsedUrl.identityKey;
    const canonicalKey =
      (page.canonicalUrl
        ? page.canonicalUrl === page.url
          ? urlKey
          : pageIdentityKey(page.canonicalUrl)
        : null) ?? urlKey;

    let keys: readonly string[];
    if (!canonicalKey) {
      keys = [];
    } else if (urlKey && urlKey !== canonicalKey) {
      keys = [canonicalKey, urlKey];
    } else {
      keys = [canonicalKey];
    }

    const entry: IndexedPageEntry<T> = {
      page,
      index,
      rankBits: parsedUrl.rankBits,
      keys,
    };
    entries[index] = entry;
    if (!entryByPageRef.has(page)) {
      entryByPageRef.set(page, entry);
    }

    for (const key of keys) {
      const bucket = pagesByKey.get(key);
      if (bucket) {
        bucket.push(entry);
      } else {
        pagesByKey.set(key, [entry]);
      }
      bestByKey.set(key, preferIndexedEntry(bestByKey.get(key), entry));
    }
  }

  const keysFor = (selectedPage: T): readonly string[] =>
    entryByPageRef.get(selectedPage)?.keys ??
    pageEquivalenceKeysList(selectedPage);

  const resolveEquivalent = (selectedPage: T): T[] => {
    const keys = keysFor(selectedPage);
    if (keys.length === 0) return [selectedPage];
    if (keys.length === 1) {
      const bucket = pagesByKey.get(keys[0]!);
      return bucket ? bucket.map((entry) => entry.page) : [];
    }

    const listA = pagesByKey.get(keys[0]!);
    const listB = pagesByKey.get(keys[1]!);
    if (!listA || listA.length === 0) {
      return listB ? listB.map((entry) => entry.page) : [];
    }
    if (!listB || listB.length === 0) {
      return listA.map((entry) => entry.page);
    }

    const merged: T[] = [];
    let i = 0;
    let j = 0;
    while (i < listA.length && j < listB.length) {
      const a = listA[i]!;
      const b = listB[j]!;
      if (a.index === b.index) {
        merged.push(a.page);
        i += 1;
        j += 1;
      } else if (a.index < b.index) {
        merged.push(a.page);
        i += 1;
      } else {
        merged.push(b.page);
        j += 1;
      }
    }
    while (i < listA.length) {
      merged.push(listA[i]!.page);
      i += 1;
    }
    while (j < listB.length) {
      merged.push(listB[j]!.page);
      j += 1;
    }
    return merged;
  };

  const resolveCanonical = (selectedPage: T): T => {
    const keys = keysFor(selectedPage);
    if (keys.length === 0) return selectedPage;

    let best: IndexedPageEntry<T> | undefined;
    for (const key of keys) {
      const bucketBest = bestByKey.get(key);
      if (bucketBest) {
        best = preferIndexedEntry(best, bucketBest);
      }
    }
    return best?.page as T;
  };

  const canonicalPages = (): T[] => {
    const seenPageIds = new Set<number>();
    const result: T[] = [];

    for (const entry of entries) {
      if (seenPageIds.has(entry.page.id)) continue;

      if (entry.keys.length === 0) {
        seenPageIds.add(entry.page.id);
        result.push(entry.page);
        continue;
      }

      let best: IndexedPageEntry<T> | undefined;
      for (const key of entry.keys) {
        const bucket = pagesByKey.get(key);
        if (bucket) {
          for (const variant of bucket) {
            seenPageIds.add(variant.page.id);
          }
        }
        const bucketBest = bestByKey.get(key);
        if (bucketBest) {
          best = preferIndexedEntry(best, bucketBest);
        }
      }

      result.push(best!.page);
    }

    return result;
  };

  return {
    resolveEquivalent,
    resolveCanonical,
    canonicalPages,
  };
}

export function resolveEquivalentProjectPageIdentities(
  selectedPage: ProjectPageIdentity,
  pageIdentities: ProjectPageIdentity[],
) {
  const selectedKeys = pageEquivalenceKeys(selectedPage);

  if (selectedKeys.size === 0) return [selectedPage];

  return pageIdentities.filter((page) => {
    for (const key of pageEquivalenceKeysList(page)) {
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
  return createProjectPageCanonicalResolver(pageIdentities).canonicalPages();
}

/**
 * The identity lookup `aggregateProjectPages` resolves each GSC row through,
 * and the reason it is a named function rather than three inline Maps: a row
 * that resolves to nothing is DROPPED (`if (!page) continue` below), so
 * anything that wants to report how much traffic that costs has to make the
 * identical decision. `summarizeUnattributedProjectPageRows` calls this same
 * function — one copy, so the count cannot drift away from the drop.
 */
type ProjectPageIdentityIndex = {
  byUrl: Map<string, ProjectPageIdentity>;
  byId: Map<number, ProjectPageIdentity>;
  canonicalByKey: Map<string, ProjectPageIdentity>;
};

function indexProjectPageIdentities(
  pageIdentities: ProjectPageIdentity[],
): ProjectPageIdentityIndex {
  const canonicalByKey = new Map<string, ProjectPageIdentity>();

  for (const page of pageIdentities) {
    const key = canonicalPageIdentityKey(page);
    if (!key) continue;

    canonicalByKey.set(
      key,
      preferredPageIdentity(canonicalByKey.get(key), page),
    );
  }

  return {
    byUrl: new Map(pageIdentities.map((page) => [page.url, page])),
    byId: new Map(pageIdentities.map((page) => [page.id, page])),
    canonicalByKey,
  };
}

/**
 * Resolves a URL measured outside the crawl (a SERP result) to the canonical
 * project page. Tolerates the variants a crawl and a SERP disagree on — trailing
 * slash, `www.` prefix, a variant row whose canonical points elsewhere — so the
 * page shows up as the entity (title + detail link), never as a bare URL.
 */
export function createProjectPageResolver(
  pageIdentities: ProjectPageIdentity[],
) {
  const index = indexProjectPageIdentities(pageIdentities);
  // Among rows sharing one URL key (`/foo` 301 vs `/foo/` 200), the live one.
  const preferLive = (
    current: ProjectPageIdentity | undefined,
    candidate: ProjectPageIdentity,
  ) => {
    if (!current) return candidate;
    const currentLive = statusBucket(current.statusCode) === "2xx";
    const candidateLive = statusBucket(candidate.statusCode) === "2xx";
    if (currentLive !== candidateLive)
      return candidateLive ? candidate : current;
    return preferredPageIdentity(current, candidate);
  };
  const byUrlKey = new Map<string, ProjectPageIdentity>();
  for (const page of pageIdentities) {
    const key = pageIdentityKey(page.url);
    if (key) byUrlKey.set(key, preferLive(byUrlKey.get(key), page));
  }
  // The page living AT the canonical URL wins over other rows that merely
  // declare it as canonical — e.g. an old slug that now 301s to it.
  const toCanonical = (page: ProjectPageIdentity) => {
    const key = canonicalPageIdentityKey(page) ?? "";
    return byUrlKey.get(key) ?? index.canonicalByKey.get(key) ?? page;
  };

  return (url: string): ProjectPageIdentity | undefined => {
    const exact = index.byUrl.get(url);
    if (exact) return toCanonical(exact);

    const key = pageIdentityKey(url);
    if (!key) return undefined;
    const altKey = key.startsWith("www.") ? key.slice(4) : `www.${key}`;
    const match =
      byUrlKey.get(key) ??
      index.canonicalByKey.get(key) ??
      byUrlKey.get(altKey) ??
      index.canonicalByKey.get(altKey);
    return match && toCanonical(match);
  };
}

/** The page a GSC row is attributed to, or `undefined` when it is attributed to none — in which case the row's clicks and impressions are dropped. */
function matchProjectPageIdentity(
  row: DailyProjectPageRow,
  index: ProjectPageIdentityIndex,
): ProjectPageIdentity | undefined {
  const matchedIdentity =
    typeof row.pageId === "number"
      ? (index.byId.get(row.pageId) ?? index.byUrl.get(row.pageUrl))
      : index.byUrl.get(row.pageUrl);
  const canonicalKey =
    matchedIdentity !== undefined
      ? canonicalPageIdentityKey(matchedIdentity)
      : pageIdentityKey(row.pageUrl);

  return index.canonicalByKey.get(canonicalKey ?? "") ?? matchedIdentity;
}

/** The URLs of the pages that `aggregateProjectPages` puts `rows` on. */
export function attributedProjectPageUrls(
  rows: Array<{ pageId: number | null; pageUrl: string }>,
  pageIdentities: ProjectPageIdentity[],
): Set<string> {
  const index = indexProjectPageIdentities(pageIdentities);
  const urls = new Set<string>();
  for (const row of rows) {
    const page = matchProjectPageIdentity(
      { ...row, clicks: 0, impressions: 0, position: 0 },
      index,
    );
    if (page) urls.add(page.url);
  }
  return urls;
}

export type UnattributedProjectPageRows = {
  rows: number;
  clicks: number;
  impressions: number;
};

/**
 * ADDITIVE (spec 6.3 finding 2). `aggregateProjectPages` drops every GSC row
 * it cannot attribute to a `pages` identity, silently — the clicks do not move
 * to an "other" bucket, they leave the response, so the pages screen's totals
 * are lower than the property's real traffic with nothing saying why.
 *
 * The honest fix is not to invent a page for the row (the URL may be one this
 * project genuinely does not own — a wrong-property sync, a URL normalized
 * differently, a page discovered after the window) and not to fold it into
 * per-page numbers (there is no page to attribute it to). It is to say how
 * much was dropped, which is what this returns. Headline per-page numbers are
 * unchanged; the response just stops implying that what it shows is
 * everything.
 *
 * `rows` is included alongside the totals because a large `rows` with zero
 * `clicks` is a different problem from a small `rows` with many — the first is
 * discovery lagging behind GSC, the second is real traffic going unreported.
 */
export function summarizeUnattributedProjectPageRows(
  rows: DailyProjectPageRow[],
  pageIdentities: ProjectPageIdentity[],
): UnattributedProjectPageRows {
  const index = indexProjectPageIdentities(pageIdentities);
  const unattributed: UnattributedProjectPageRows = {
    rows: 0,
    clicks: 0,
    impressions: 0,
  };

  for (const row of rows) {
    if (matchProjectPageIdentity(row, index)) continue;

    unattributed.rows += 1;
    unattributed.clicks += toNumber(row.clicks);
    unattributed.impressions += toNumber(row.impressions);
  }

  return unattributed;
}

export function aggregateProjectPages(
  rows: DailyProjectPageRow[],
  pageIdentities: ProjectPageIdentity[],
): ProjectPageRow[] {
  const index = indexProjectPageIdentities(pageIdentities);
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
    const page = matchProjectPageIdentity(row, index);

    // The drop spec 6.3 finding 2 is about. It stays a drop: there is no page
    // to attribute the row to, and inventing one would put traffic on a URL
    // this project may not own. What changed is that it is no longer silent —
    // `summarizeUnattributedProjectPageRows` counts exactly the rows this
    // line discards, through the same `matchProjectPageIdentity` call.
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
  const canonicalResolver = createProjectPageCanonicalResolver(pageIdentities);

  for (const row of rows) {
    const matchedIdentity =
      typeof row.pageId === "number"
        ? (pageIdentityById.get(row.pageId) ??
          pageIdentityByUrl.get(row.pageUrl))
        : pageIdentityByUrl.get(row.pageUrl);
    if (!matchedIdentity) continue;

    const page = canonicalResolver.resolveCanonical(matchedIdentity);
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

/**
 * `unattributed` is passed in rather than derived here because this function
 * receives the already-AGGREGATED pages, which by construction no longer
 * contain the dropped rows — the count has to come from the raw GSC rows, and
 * only the caller still has them.
 */
export function summarizeProjectPages(
  pages: ProjectPageRow[],
  pageIdentities: ProjectPageIdentity[],
  unattributed: UnattributedProjectPageRows = emptyUnattributedProjectPageRows(),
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
    unattributed,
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
