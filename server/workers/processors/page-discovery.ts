import {
  chooseSitemapsToRead,
  extractUrlsFromGscDailyPage,
  findPagesByUrls,
  linkDiscoveredPagesToGscRows,
  loadPropertyForDiscovery,
  touchPagesLastSeen,
  upsertDiscoveredPages,
} from "#server/services/pages/discovery";
import {
  CWV_DESKTOP_JOB_PRIORITY,
  pagesDueForDesktop,
} from "#server/services/cwv/runs";
import {
  recordFailedSitemapCrawl,
  recordSuccessfulSitemapCrawl,
} from "#server/services/sitemaps/write";
import { asSystem } from "#server/services/context";
import {
  recordSitemapCrawl,
  type SitemapEntry,
} from "#server/services/indexnow/sitemap-state";
import { queues } from "../queues";
import { rematchLandingPages } from "#server/services/analytics/sync";
import { parseStringPromise } from "xml2js";
import { missingRow, toJobError } from "../lib/job-failures";
import { componentLogger } from "#server/infra/logger";
import { jobLogger } from "../lib/job-logger";

import {
  safeFetch,
  SITEMAP_MAX_BYTES,
} from "#server/infra/outbound/safe-fetch";
import { UrlValidationError } from "#server/infra/outbound/url-policy";
import { getDomain } from "tldts";
import {
  publishProjectEvent,
  createPageDiscoveryEvent,
} from "#server/services/events/project-events";
/**
 * The sitemap helpers below are module-level functions with no access to the
 * job, so they log through a component logger. The processor itself uses
 * `jobLogger(job)` and therefore carries the job correlation fields; only the
 * recursive sitemap crawl loses them, which is the trade for not threading a
 * logger through four helper signatures.
 */
const log = componentLogger("pageDiscovery");

/**
 * Extract registrable domain from URL using Public Suffix List
 * e.g., "https://sub.example.com" -> "example.com"
 * e.g., "https://sub.example.co.uk" -> "example.co.uk"
 * Handles multi-level TLDs correctly via tldts package
 *
 * FIXED: Returns null for invalid URLs to prevent domain spoofing
 */
function extractRegistrableDomain(url: string): string | null {
  try {
    if (url.startsWith("sc-domain:")) {
      const domain = url.slice("sc-domain:".length).trim().toLowerCase();
      return domain || null;
    }

    // Support bare domains (e.g. "example.com").
    if (!url.includes("://")) {
      const normalized = url.trim().toLowerCase();
      if (!normalized) return null;
      const domain = getDomain(normalized, { extractHostname: false });
      return domain || normalized;
    }

    const parsedUrl = new URL(url);
    const hostname = parsedUrl.hostname;

    // Reject if no hostname or invalid hostname
    if (!hostname) {
      return null;
    }

    // Handle localhost and IPv4 addresses (no domain spoofing possible)
    if (hostname === "localhost" || /^\d+(\.\d+){3}$/.test(hostname)) {
      return hostname;
    }

    // Use tldts to get the registrable domain (handles public suffix list)
    const domain = getDomain(hostname, { extractHostname: false });

    // Reject if result is null or identical to hostname (means it's a public suffix or invalid)
    if (!domain) {
      return null;
    }

    return domain;
  } catch {
    return null;
  }
}

function buildSitemapBaseUrl(
  propertyUrl: string,
  propertyType: string,
  projectRootUrl?: string,
): string {
  if (
    propertyType === "domain" ||
    propertyUrl.startsWith("sc-domain:") ||
    !propertyUrl.includes("://")
  ) {
    return projectRootUrl || propertyUrl;
  }

  return propertyUrl;
}

/** One sitemap file. Throws when it cannot be read whole. */
async function fetchSitemap(url: string): Promise<string> {
  const result = await safeFetch(url, {
    maxBytes: SITEMAP_MAX_BYTES,
    readBody: () => true,
  });

  if (result.error) {
    throw new UrlValidationError(result.error.message, result.error.code);
  }
  const status = result.finalStatus ?? 0;
  if (status < 200 || status > 299) {
    throw new Error(`HTTP ${status}`);
  }
  if (result.truncated) {
    throw new Error("Sitemap is larger than 10 MB");
  }

  return result.body?.toString("utf8") ?? "";
}

/** The text of an element's first child, which xml2js gives as a string. */
function firstText(value: unknown): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === "string" && first.trim() ? first.trim() : null;
}

/**
 * Parse sitemap XML and extract every <loc> with its <lastmod>, when it has one.
 */
async function parseSitemapXml(xmlContent: string): Promise<SitemapEntry[]> {
  try {
    const parsed = await parseStringPromise(xmlContent);

    const urls: SitemapEntry[] = [];

    // Handle sitemap index (urlset with sitemaps)
    if (parsed.sitemapindex?.sitemap) {
      const sitemaps = Array.isArray(parsed.sitemapindex.sitemap)
        ? parsed.sitemapindex.sitemap
        : [parsed.sitemapindex.sitemap];

      for (const sitemap of sitemaps) {
        const loc = sitemap.loc?.[0];
        if (loc && typeof loc === "string") {
          urls.push({ url: loc, lastmod: firstText(sitemap.lastmod) });
        }
      }
    }

    // Handle regular sitemap (urlset with urls)
    if (parsed.urlset?.url) {
      const urlEntries = Array.isArray(parsed.urlset.url)
        ? parsed.urlset.url
        : [parsed.urlset.url];

      for (const entry of urlEntries) {
        const loc = entry.loc?.[0];
        if (loc && typeof loc === "string") {
          urls.push({ url: loc, lastmod: firstText(entry.lastmod) });
        }
      }
    }

    return urls;
  } catch (error) {
    log.warn({ err: error }, "sitemap XML did not parse");
    return [];
  }
}

/**
 * The URLs one sitemap yielded, plus why it yielded none.
 *
 * The reason used to exist only as a log line: every failure path here
 * returned a bare `[]`, which the caller could not tell apart from "this
 * guessed path is simply not a sitemap". A site whose sitemap answers 403 to
 * our crawler therefore reported the same sitemap coverage as a site with no
 * sitemap at all — every page "fehlt", no record of an attempt anywhere.
 */
type SitemapCrawlResult = {
  entries: SitemapEntry[];
  error?: string;
  /** Some child of an index failed, so `entries` is not the whole sitemap. */
  incomplete?: boolean;
};

/** Both sitemap paths this worker tries are guesses, so a 404 on one of them
 *  is the normal case, not a failure worth recording every day. */
const isMissingSitemap = (error: string) => error.includes("HTTP 404");

const sitemapFailure = (error: unknown): SitemapCrawlResult => ({
  entries: [],
  error: error instanceof Error ? error.message : String(error),
});

/**
 * Recursively fetch and parse all sitemaps in a sitemap index
 * Validates all URLs for SSRF protection
 */
async function fetchAllSitemapUrls(
  sitemapUrl: string,
  maxDepth: number = 2,
  currentDepth: number = 0,
  allowedDomain?: string,
): Promise<SitemapCrawlResult> {
  if (currentDepth >= maxDepth) return { entries: [] };

  try {
    // If allowed domain is specified, ensure URL is from same registrable domain
    if (allowedDomain) {
      const sitemapDomain = extractRegistrableDomain(sitemapUrl);
      if (!sitemapDomain) {
        log.debug(
          { sitemapUrl, reason: "invalid-domain" },
          "rejected sitemap URL",
        );
        return { entries: [], error: `invalid domain: ${sitemapUrl}` };
      }
      if (sitemapDomain !== allowedDomain) {
        log.debug(
          {
            sitemapUrl,
            allowedDomain,
            sitemapDomain,
            reason: "domain-mismatch",
          },
          "rejected sitemap URL",
        );
        return {
          entries: [],
          error: `domain mismatch: ${sitemapUrl} is not on ${allowedDomain}`,
        };
      }
    }

    log.debug({ sitemapUrl, depth: currentDepth }, "fetching sitemap");
    const xmlContent = await fetchSitemap(sitemapUrl);
    const parsedEntries = await parseSitemapXml(xmlContent);
    const urls = parsedEntries.map((entry) => entry.url);

    // If all URLs are sitemaps (contain /sitemap), recursively fetch them
    const allSitemaps = urls.every(
      (url) => url.includes("sitemap") || url.endsWith(".xml"),
    );

    if (allSitemaps && currentDepth < maxDepth - 1) {
      log.debug(
        { sitemapUrl, subSitemaps: urls.length, depth: currentDepth },
        "recursing into sitemap index",
      );
      const allEntries: SitemapEntry[] = [];
      // The first child failure is kept as this index's reason. An index whose
      // children all fail yields nothing, and "sitemap_pages.xml: HTTP 403" is
      // the sentence that explains it — the index itself fetched fine.
      let childError: string | undefined;
      let incomplete = false;

      for (const url of urls) {
        const child = await fetchAllSitemapUrls(
          url,
          maxDepth,
          currentDepth + 1,
          allowedDomain,
        );
        allEntries.push(...child.entries);
        if (child.error || child.incomplete) incomplete = true;
        if (childError === undefined && child.error) {
          childError = `${url}: ${child.error}`;
        }
      }

      return allEntries.length > 0
        ? { entries: allEntries, ...(incomplete && { incomplete }) }
        : { entries: [], error: childError ?? `no URLs in ${sitemapUrl}` };
    }

    // Otherwise, these are page URLs
    return parsedEntries.length > 0
      ? {
          entries: parsedEntries.map((entry) => ({
            ...entry,
            sitemap: sitemapUrl,
          })),
        }
      : { entries: [], error: `no <loc> entries in ${sitemapUrl}` };
  } catch (error) {
    if (error instanceof UrlValidationError) {
      log.warn(
        { sitemapUrl, reason: error.message },
        "sitemap URL failed validation",
      );
    } else {
      log.warn({ err: error, sitemapUrl }, "sitemap fetch failed");
    }
    return sitemapFailure(error);
  }
}

interface PageDiscoveryJob {
  data: {
    projectGscPropertyId: number;
    discoverySources?: string[];
    /** Read only these sitemaps, e.g. when the user refreshes one. */
    sitemapUrls?: string[];
  };
}

export async function processPageDiscovery(job: PageDiscoveryJob) {
  const {
    projectGscPropertyId,
    discoverySources = ["gsc", "sitemap"],
    sitemapUrls: onlySitemapUrls,
  } = job.data;

  const log = jobLogger(job).child({ projectGscPropertyId });

  try {
    // Load property and related project
    const property = await loadPropertyForDiscovery(projectGscPropertyId);

    if (!property) {
      // Dead-letter: a deleted GSC property never comes back.
      throw missingRow(`Property ${projectGscPropertyId} not found`);
    }

    const projectId = property.projectId;
    const cwvEnabled = property.project?.cwvEnabled ?? true;
    const allDiscoveredUrls: Set<string> = new Set();
    const sourcesProcessed: string[] = [];
    // URLs found but not kept, because their registrable domain did not match
    // the property's. They used to leave only a console.warn, so a property
    // configured against the wrong domain discovered nothing and reported
    // `urlsDiscovered: 0` — identical to a site with no pages.
    let urlsRejected = 0;
    // Reported on the job event so "the sitemap step ran" and "the sitemap
    // step found something" stop looking identical in the admin task log:
    // `urlsDiscovered` mixes GSC and sitemap URLs and cannot tell them apart.
    let sitemapUrlsFound = 0;
    const sitemapErrors: string[] = [];
    // What the sitemaps listed, with their dates, for IndexNow. Later sitemaps
    // win for a URL they share.
    const sitemapEntriesByUrl = new Map<string, SitemapEntry>();
    const allowedRegistrableDomain = extractRegistrableDomain(
      property.propertyUrl,
    );

    // Reject property if domain extraction fails
    if (!allowedRegistrableDomain) {
      // Dead-letter: the stored property URL is malformed. Only an edit to
      // the property fixes that, and an edit re-enqueues discovery anyway.
      throw missingRow(
        `Invalid property URL: cannot extract registrable domain from ${property.propertyUrl}`,
      );
    }

    // Source 1: Extract URLs from GSC daily page data
    if (discoverySources.includes("gsc")) {
      const gscUrls = await extractUrlsFromGscDailyPage(projectGscPropertyId);
      log.debug({ urls: gscUrls.length }, "extracted URLs from GSC page data");

      // Validate GSC URLs against same registrable domain
      for (const url of gscUrls) {
        try {
          const urlDomain = extractRegistrableDomain(url);
          if (!urlDomain) {
            log.debug({ reason: "invalid-domain" }, "rejected GSC URL");
            urlsRejected++;
            continue;
          }
          if (urlDomain === allowedRegistrableDomain) {
            allDiscoveredUrls.add(url);
          } else {
            log.debug(
              {
                reason: "domain-mismatch",
                urlDomain,
                allowedRegistrableDomain,
              },
              "rejected GSC URL",
            );
            urlsRejected++;
          }
        } catch (error) {
          log.warn({ err: error }, "GSC URL validation threw");
          urlsRejected++;
        }
      }
      sourcesProcessed.push("gsc");
    }

    // Source 2: Fetch and parse sitemaps
    if (discoverySources.includes("sitemap")) {
      log.debug("fetching sitemaps");

      const sitemapBaseUrl = buildSitemapBaseUrl(
        property.propertyUrl,
        property.propertyType,
        property.project?.rootUrl,
      ).replace(/\/+$/, "");

      // Try common sitemap locations, plus the ones the user added, minus the
      // ones the user ignored or removed.
      const guessedSitemapUrls = [
        `${sitemapBaseUrl}/sitemap.xml`,
        `${sitemapBaseUrl}/sitemap_index.xml`,
      ];
      const sitemapUrls = await chooseSitemapsToRead(
        projectId,
        guessedSitemapUrls,
        onlySitemapUrls,
      );

      // A 404 only means "not there" for a path nobody asked for. A sitemap
      // the user added, or asked to refresh, that answers 404 is a real error.
      const isGuess = (url: string) =>
        !onlySitemapUrls && guessedSitemapUrls.includes(url);

      // Whether every sitemap was read whole; only then may IndexNow forget
      // URLs that are no longer listed. A refresh of chosen sitemaps never is.
      let crawlComplete = !onlySitemapUrls;

      for (const sitemapUrl of sitemapUrls) {
        try {
          const {
            entries: fetchedEntries,
            error: sitemapError,
            incomplete: sitemapIncomplete,
          } = await fetchAllSitemapUrls(
            sitemapUrl,
            3,
            0,
            allowedRegistrableDomain,
          );
          if (
            sitemapIncomplete ||
            (sitemapError &&
              !(isGuess(sitemapUrl) && isMissingSitemap(sitemapError)))
          ) {
            crawlComplete = false;
          }
          const fetchedSitemapUrls = fetchedEntries.map((entry) => entry.url);
          log.debug(
            { sitemapUrl, urls: fetchedSitemapUrls.length, sitemapError },
            "read sitemap",
          );

          // Validate discovered URLs against same registrable domain
          const validatedEntriesForThisCandidate: SitemapEntry[] = [];
          for (const discoveredEntry of fetchedEntries) {
            const discoveredUrl = discoveredEntry.url;
            try {
              const urlDomain = extractRegistrableDomain(discoveredUrl);
              if (!urlDomain) {
                log.debug(
                  { reason: "invalid-domain" },
                  "rejected discovered URL",
                );
                urlsRejected++;
                continue;
              }
              if (urlDomain === allowedRegistrableDomain) {
                allDiscoveredUrls.add(discoveredUrl);
                validatedEntriesForThisCandidate.push(discoveredEntry);
                sitemapEntriesByUrl.set(discoveredUrl, discoveredEntry);
              } else {
                log.debug(
                  {
                    reason: "domain-mismatch",
                    urlDomain,
                    allowedRegistrableDomain,
                  },
                  "rejected discovered URL",
                );
                urlsRejected++;
              }
            } catch (error) {
              log.warn({ err: error }, "discovered URL validation threw");
              urlsRejected++;
            }
          }

          // Record real sitemap-membership tracking for this candidate.
          // `fetchedSitemapUrls.length > 0` is the signal that this candidate
          // is an actual sitemap, not a 404 miss on a guessed path.
          if (fetchedSitemapUrls.length > 0) {
            sitemapUrlsFound += fetchedSitemapUrls.length;
            try {
              await recordSuccessfulSitemapCrawl(
                projectId,
                sitemapUrl,
                validatedEntriesForThisCandidate,
              );
            } catch (error) {
              log.warn(
                { err: error, sitemapUrl },
                "failed to record sitemap crawl",
              );
            }
          } else if (
            sitemapError &&
            !(isGuess(sitemapUrl) && isMissingSitemap(sitemapError))
          ) {
            // A sitemap that exists but gave us nothing — 403 from a bot
            // filter, a parse failure, a sub-sitemap that died. Without this
            // row the only symptom is every page reading "not in sitemap",
            // with nothing anywhere saying why. A 404 is excluded on purpose:
            // both paths above are guesses, and a miss on a guess is not an
            // error worth a daily row.
            sitemapErrors.push(`${sitemapUrl}: ${sitemapError}`);
            log.warn(
              { sitemapUrl, reason: sitemapError },
              "sitemap candidate produced no URLs",
            );
            try {
              await recordFailedSitemapCrawl(
                projectId,
                sitemapUrl,
                sitemapError,
              );
            } catch (error) {
              log.warn(
                { err: error, sitemapUrl },
                "failed to record the failed sitemap crawl",
              );
            }
          }
        } catch (error) {
          crawlComplete = false;
          if (error instanceof UrlValidationError) {
            log.debug(
              { sitemapUrl, reason: error.message },
              "sitemap candidate failed validation",
            );
          } else {
            log.debug({ sitemapUrl }, "no sitemap at candidate URL");
          }
        }
      }

      sourcesProcessed.push("sitemap");

      // IndexNow learns what the sitemaps now say. Its own failure must not
      // fail the discovery.
      try {
        await recordSitemapCrawl(
          asSystem("page-discovery"),
          projectId,
          [...sitemapEntriesByUrl.values()],
          { complete: crawlComplete },
        );
      } catch (error) {
        log.warn(
          { err: error },
          "failed to record sitemap entries for IndexNow",
        );
      }
    }

    const urlsToProcess = Array.from(allDiscoveredUrls);
    log.debug({ urls: urlsToProcess.length }, "deduplicated discovered URLs");

    // Insert or update pages in database in chunked batches (~3 queries per
    // 1,000 URLs) and reuse the resulting url -> pageId map across GSC linking
    // and follow-up job enqueueing.
    let newPagesCreated = 0;
    let existingPagesUpdated = 0;
    const urlToPageId = new Map<string, number>();

    if (urlsToProcess.length > 0) {
      const today = new Date().toISOString().slice(0, 10);
      const existingPages = await findPagesByUrls(projectId, urlsToProcess);

      const existingPageIds: number[] = [];
      const newPageRows: Array<{
        projectId: number;
        url: string;
        firstSeenDate: string;
        lastSeenDate: string;
      }> = [];

      for (const url of urlsToProcess) {
        const existingPage = existingPages.get(url);
        if (existingPage) {
          existingPageIds.push(existingPage.id);
          urlToPageId.set(url, existingPage.id);
        } else {
          newPageRows.push({
            projectId,
            url,
            firstSeenDate: today,
            lastSeenDate: today,
          });
        }
      }

      if (existingPageIds.length > 0) {
        await touchPagesLastSeen(projectId, existingPageIds, today);
        existingPagesUpdated += existingPageIds.length;
      }

      if (newPageRows.length > 0) {
        const upsertedPages = await upsertDiscoveredPages(newPageRows);
        for (const page of upsertedPages) {
          urlToPageId.set(page.url, page.id);
          if (page.inserted) {
            newPagesCreated++;
          } else {
            existingPagesUpdated++;
          }
        }
      }
    }

    log.debug(
      { newPagesCreated, existingPagesUpdated },
      "persisted discovered pages",
    );

    // Link discovered pages back into GSC page-level tables for downstream
    // analysis, reusing the in-memory url -> pageId map built above.
    await linkDiscoveredPagesToGscRows(projectGscPropertyId, urlToPageId);

    // Emit page:status-check job for each discovered page
    log.debug(
      { pages: urlsToProcess.length },
      "emitting per-page follow-up jobs",
    );

    const measuredPages: Array<{ pageId: number; pageUrl: string }> = [];
    for (const url of urlsToProcess) {
      try {
        const pageId = urlToPageId.get(url);

        if (pageId !== undefined) {
          await queues.pageStatusCheck.add(`page-status-check-${pageId}`, {
            pageId,
          });

          // Emit cwv-on-discovery job if CWV is enabled for project
          if (cwvEnabled) {
            await queues.cwvOnDiscovery.add(`cwv-on-discovery-${pageId}`, {
              pageId,
              pageUrl: url,
              device: "mobile",
            });
            measuredPages.push({ pageId, pageUrl: url });
          }
        }
      } catch (error) {
        log.warn({ err: error, url }, "failed to emit per-page follow-up job");
      }
    }

    // Desktop is measured on a page when its last desktop run is old, not on
    // every discovery: the worker has one browser slot and mobile already uses it.
    if (measuredPages.length > 0) {
      try {
        const due = new Set(
          await pagesDueForDesktop(
            projectId,
            measuredPages.map(({ pageId }) => pageId),
          ),
        );
        for (const { pageId, pageUrl } of measuredPages) {
          if (!due.has(pageId)) continue;
          // One job per page at a time, however often discovery runs.
          await queues.cwvOnDiscovery.add(
            `cwv-on-discovery-desktop-${pageId}`,
            { pageId, pageUrl, device: "desktop" },
            {
              jobId: `cwv-desktop-${pageId}`,
              priority: CWV_DESKTOP_JOB_PRIORITY,
            },
          );
        }
      } catch (error) {
        log.warn({ err: error }, "failed to emit the desktop CWV jobs");
      }
    }

    // Publish page discovery event to realtime stream
    try {
      const discoveryEvent = createPageDiscoveryEvent(
        urlsToProcess.length,
        newPagesCreated,
        existingPagesUpdated,
      );
      await publishProjectEvent(projectId, discoveryEvent);
      log.debug({ projectId }, "published discovery event");
    } catch (error) {
      log.warn({ err: error, projectId }, "failed to publish discovery event");
    }

    // New pages can claim analytics landing pages that had no match before.
    if (newPagesCreated > 0) {
      try {
        await rematchLandingPages(projectId);
      } catch (error) {
        log.warn({ err: error, projectId }, "failed to rematch landing pages");
      }
    }

    log.info(
      {
        projectId,
        urlsDiscovered: urlsToProcess.length,
        urlsRejected,
        sitemapUrlsFound,
        sitemapErrors,
        newPagesCreated,
        existingPagesUpdated,
        sourcesProcessed,
      },
      "page discovery completed",
    );

    return {
      success: true,
      projectGscPropertyId,
      urlsDiscovered: urlsToProcess.length,
      urlsRejected,
      sitemapUrlsFound,
      sitemapErrors,
      newPagesCreated,
      existingPagesUpdated,
      sourcesProcessed,
    };
  } catch (error) {
    log.error({ err: error }, "page discovery failed");
    throw toJobError(error);
  }
}
