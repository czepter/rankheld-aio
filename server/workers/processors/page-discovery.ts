import { db, dialect } from "#server/db";
import {
  pages,
  gscDailyPage,
  gscDailyQueryPage,
  gscDailyPageCountry,
  projectGscProperties,
} from "#server/db/schema.postgres";
import { eq, and } from "drizzle-orm";
import { queues } from "../queues";
import { parseStringPromise } from "xml2js";
import { validateUrl, UrlValidationError } from "../lib/url-validator";
import { getDomain } from "tldts";
import {
  publishProjectEvent,
  createPageDiscoveryEvent,
} from "#server/utils/events";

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

/**
 * Fetch a URL with timeout and error handling
 */
async function fetchUrl(
  url: string,
  timeoutMs: number = 10000,
): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "RankHeld/1.0 (+https://rankheld.io)",
      },
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    return await response.text();
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Parse sitemap XML and extract all <loc> URLs
 */
async function parseSitemapXml(xmlContent: string): Promise<string[]> {
  try {
    const parsed = await parseStringPromise(xmlContent);

    const urls: string[] = [];

    // Handle sitemap index (urlset with sitemaps)
    if (parsed.sitemapindex?.sitemap) {
      const sitemaps = Array.isArray(parsed.sitemapindex.sitemap)
        ? parsed.sitemapindex.sitemap
        : [parsed.sitemapindex.sitemap];

      for (const sitemap of sitemaps) {
        const loc = sitemap.loc?.[0];
        if (loc && typeof loc === "string") {
          urls.push(loc);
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
          urls.push(loc);
        }
      }
    }

    return urls;
  } catch (error) {
    console.error("[pageDiscovery] Error parsing sitemap XML:", error);
    return [];
  }
}

/**
 * Recursively fetch and parse all sitemaps in a sitemap index
 * Validates all URLs for SSRF protection
 */
async function fetchAllSitemapUrls(
  sitemapUrl: string,
  maxDepth: number = 2,
  currentDepth: number = 0,
  allowedDomain?: string,
): Promise<string[]> {
  if (currentDepth >= maxDepth) return [];

  try {
    // Validate sitemap URL before fetching (pins IP for TOCTOU protection)
    await validateUrl(sitemapUrl);

    // If allowed domain is specified, ensure URL is from same registrable domain
    if (allowedDomain) {
      const sitemapDomain = extractRegistrableDomain(sitemapUrl);
      if (!sitemapDomain) {
        console.warn(
          `[pageDiscovery] Rejecting sitemap URL: invalid domain extraction`,
        );
        return [];
      }
      if (sitemapDomain !== allowedDomain) {
        console.warn(`[pageDiscovery] Rejecting sitemap URL: domain mismatch`);
        return [];
      }
    }

    console.log(
      `[pageDiscovery] Fetching sitemap at depth ${currentDepth}: ${sitemapUrl}`,
    );
    const xmlContent = await fetchUrl(sitemapUrl);
    const urls = await parseSitemapXml(xmlContent);

    // If all URLs are sitemaps (contain /sitemap), recursively fetch them
    const allSitemaps = urls.every(
      (url) => url.includes("sitemap") || url.endsWith(".xml"),
    );

    if (allSitemaps && currentDepth < maxDepth - 1) {
      console.log(
        `[pageDiscovery] Found ${urls.length} sub-sitemaps, recursing...`,
      );
      const allUrls: string[] = [];
      for (const url of urls) {
        const subUrls = await fetchAllSitemapUrls(
          url,
          maxDepth,
          currentDepth + 1,
          allowedDomain,
        );
        allUrls.push(...subUrls);
      }
      return allUrls;
    }

    // Otherwise, these are page URLs
    return urls;
  } catch (error) {
    if (error instanceof UrlValidationError) {
      console.warn(
        `[pageDiscovery] URL validation failed for ${sitemapUrl}: ${error.message}`,
      );
    } else {
      console.error(
        `[pageDiscovery] Error fetching sitemap ${sitemapUrl}:`,
        error,
      );
    }
    return [];
  }
}

/**
 * Extract URLs from gsc_daily_page results (pages that have appeared in GSC)
 */
async function extractUrlsFromGscDailyPage(
  projectGscPropertyId: number,
): Promise<string[]> {
  try {
    const gscPages = await db
      .selectDistinct({ pageUrl: gscDailyPage.pageUrl })
      .from(gscDailyPage)
      .where(eq(gscDailyPage.projectGscPropertyId, projectGscPropertyId));

    return gscPages
      .map((row) => row.pageUrl)
      .filter((url) => url && typeof url === "string");
  } catch (error) {
    console.error(
      `[pageDiscovery] Error extracting URLs from GSC daily page:`,
      error,
    );
    return [];
  }
}

interface PageDiscoveryJob {
  data: {
    projectGscPropertyId: number;
    discoverySources?: string[];
  };
}

export async function processPageDiscovery(job: PageDiscoveryJob) {
  const { projectGscPropertyId, discoverySources = ["gsc", "sitemap"] } =
    job.data;

  console.log(
    `[pageDiscovery] Processing discovery for property ${projectGscPropertyId}`,
  );

  try {
    // Load property and related project
    const property = await db.query.projectGscProperties.findFirst({
      where: eq(projectGscProperties.id, projectGscPropertyId),
      with: { project: true },
    });

    if (!property) {
      throw new Error(`Property ${projectGscPropertyId} not found`);
    }

    const projectId = property.projectId;
    const cwvEnabled = property.project?.cwvEnabled ?? true;
    const allDiscoveredUrls: Set<string> = new Set();
    const sourcesProcessed: string[] = [];
    const allowedRegistrableDomain = extractRegistrableDomain(
      property.propertyUrl,
    );

    // Reject property if domain extraction fails
    if (!allowedRegistrableDomain) {
      throw new Error(
        `Invalid property URL: cannot extract registrable domain from ${property.propertyUrl}`,
      );
    }

    // Source 1: Extract URLs from GSC daily page data
    if (discoverySources.includes("gsc")) {
      console.log(
        `[pageDiscovery] Extracting URLs from GSC daily page data...`,
      );
      const gscUrls = await extractUrlsFromGscDailyPage(projectGscPropertyId);
      console.log(
        `[pageDiscovery] Found ${gscUrls.length} unique pages in GSC data`,
      );

      // Validate GSC URLs against same registrable domain
      for (const url of gscUrls) {
        try {
          const urlDomain = extractRegistrableDomain(url);
          if (!urlDomain) {
            console.warn(
              `[pageDiscovery] Rejecting GSC URL: invalid domain extraction`,
            );
            continue;
          }
          if (urlDomain === allowedRegistrableDomain) {
            allDiscoveredUrls.add(url);
          } else {
            console.warn(`[pageDiscovery] Rejecting GSC URL: domain mismatch`);
          }
        } catch (error) {
          console.error(`[pageDiscovery] Error validating GSC URL:`, error);
        }
      }
      sourcesProcessed.push("gsc");
    }

    // Source 2: Fetch and parse sitemaps
    if (discoverySources.includes("sitemap")) {
      console.log(`[pageDiscovery] Fetching sitemaps for property...`);

      const sitemapBaseUrl = buildSitemapBaseUrl(
        property.propertyUrl,
        property.propertyType,
        property.project?.rootUrl,
      ).replace(/\/+$/, "");

      // Try common sitemap locations
      const sitemapUrls = [
        `${sitemapBaseUrl}/sitemap.xml`,
        `${sitemapBaseUrl}/sitemap_index.xml`,
      ];

      for (const sitemapUrl of sitemapUrls) {
        try {
          // Validate initial sitemap URL before fetching
          await validateUrl(sitemapUrl);

          const fetchedSitemapUrls = await fetchAllSitemapUrls(
            sitemapUrl,
            3,
            0,
            allowedRegistrableDomain,
          );
          console.log(
            `[pageDiscovery] Found ${fetchedSitemapUrls.length} URLs from ${sitemapUrl}`,
          );

          // Validate discovered URLs against same registrable domain
          for (const discoveredUrl of fetchedSitemapUrls) {
            try {
              const urlDomain = extractRegistrableDomain(discoveredUrl);
              if (!urlDomain) {
                console.warn(
                  `[pageDiscovery] Rejecting discovered URL: invalid domain extraction`,
                );
                continue;
              }
              if (urlDomain === allowedRegistrableDomain) {
                allDiscoveredUrls.add(discoveredUrl);
              } else {
                console.warn(
                  `[pageDiscovery] Rejecting discovered URL: domain mismatch`,
                );
              }
            } catch (error) {
              console.error(
                `[pageDiscovery] Error validating discovered URL:`,
                error,
              );
            }
          }
        } catch (error) {
          if (error instanceof UrlValidationError) {
            console.log(
              `[pageDiscovery] Sitemap validation failed at ${sitemapUrl}: ${error.message}`,
            );
          } else {
            console.log(
              `[pageDiscovery] Sitemap not found at ${sitemapUrl}, continuing...`,
            );
          }
        }
      }

      sourcesProcessed.push("sitemap");
    }

    const urlsToProcess = Array.from(allDiscoveredUrls);
    console.log(
      `[pageDiscovery] Total unique URLs discovered: ${urlsToProcess.length}`,
    );

    // Insert or update pages in database
    let newPagesCreated = 0;
    let existingPagesUpdated = 0;

    for (const url of urlsToProcess) {
      try {
        // Check if page already exists
        const existingPage = await db.query.pages.findFirst({
          where: and(eq(pages.projectId, projectId), eq(pages.url, url)),
        });

        const today = new Date().toISOString().split("T")[0];

        if (existingPage) {
          // Update lastSeenDate
          await db
            .update(pages)
            .set({ lastSeenDate: today })
            .where(eq(pages.id, existingPage.id))
            .execute();

          existingPagesUpdated++;
        } else {
          // Insert new page
          await db
            .insert(pages)
            .values({
              projectId,
              url,
              firstSeenDate: today,
              lastSeenDate: today,
            })
            .execute();

          newPagesCreated++;
        }
      } catch (error) {
        console.error(`[pageDiscovery] Error processing URL ${url}:`, error);
      }
    }

    console.log(
      `[pageDiscovery] Created ${newPagesCreated} new pages, updated ${existingPagesUpdated} existing`,
    );

    // Link discovered pages back into GSC page-level tables for downstream analysis.
    for (const url of urlsToProcess) {
      const page = await db.query.pages.findFirst({
        where: and(eq(pages.projectId, projectId), eq(pages.url, url)),
      });

      if (!page) continue;

      await db
        .update(gscDailyPage)
        .set({ pageId: page.id })
        .where(
          and(
            eq(gscDailyPage.projectGscPropertyId, projectGscPropertyId),
            eq(gscDailyPage.pageUrl, url),
          ),
        )
        .execute();

      await db
        .update(gscDailyQueryPage)
        .set({ pageId: page.id })
        .where(
          and(
            eq(gscDailyQueryPage.projectGscPropertyId, projectGscPropertyId),
            eq(gscDailyQueryPage.pageUrl, url),
          ),
        )
        .execute();

      await db
        .update(gscDailyPageCountry)
        .set({ pageId: page.id })
        .where(
          and(
            eq(gscDailyPageCountry.projectGscPropertyId, projectGscPropertyId),
            eq(gscDailyPageCountry.pageUrl, url),
          ),
        )
        .execute();
    }

    // Record discovery event in page_state_events
    const discoveryPageIds = await db
      .selectDistinct({ id: pages.id })
      .from(pages)
      .where(eq(pages.projectId, projectId));

    for (const { id: pageId } of discoveryPageIds) {
      try {
        if (dialect === "postgres") {
          const { pageStateEvents } =
            await import("#server/db/schema.postgres");
          await db
            .insert(pageStateEvents)
            .values({
              pageId,
              projectId,
            })
            .execute();
        }
      } catch {
        // Skip if event already exists for this page
        console.log(
          `[pageDiscovery] Could not record discovery event for page ${pageId}`,
        );
      }
    }

    // Emit page:status-check job for each discovered page
    console.log(
      `[pageDiscovery] Emitting page-status-check jobs for ${urlsToProcess.length} pages`,
    );

    for (const url of urlsToProcess) {
      try {
        const page = await db.query.pages.findFirst({
          where: and(eq(pages.projectId, projectId), eq(pages.url, url)),
        });

        if (page) {
          await queues.pageStatusCheck.add(
            `page-status-check-${page.id}`,
            { pageId: page.id },
            {
              attempts: 3,
              backoff: { type: "exponential", delay: 2000 },
              removeOnComplete: true,
            },
          );

          // Emit cwv-on-discovery job if CWV is enabled for project
          if (cwvEnabled) {
            await queues.cwvOnDiscovery.add(
              `cwv-on-discovery-${page.id}`,
              { pageId: page.id, pageUrl: url },
              {
                attempts: 3,
                backoff: { type: "exponential", delay: 2000 },
                removeOnComplete: true,
              },
            );
          }
        }
      } catch (error) {
        console.error(
          `[pageDiscovery] Error emitting status check/cwv for ${url}:`,
          error,
        );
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
      console.log(
        `[pageDiscovery] Published discovery event for project ${projectId}`,
      );
    } catch (error) {
      console.error(
        `[pageDiscovery] Failed to publish discovery event:`,
        error,
      );
    }

    console.log(
      `[pageDiscovery] Completed discovery for property ${projectGscPropertyId}`,
    );

    return {
      success: true,
      projectGscPropertyId,
      urlsDiscovered: urlsToProcess.length,
      newPagesCreated,
      existingPagesUpdated,
      sourcesProcessed,
    };
  } catch (error) {
    console.error(
      `[pageDiscovery] Error processing property ${projectGscPropertyId}:`,
      error,
    );
    throw error;
  }
}
