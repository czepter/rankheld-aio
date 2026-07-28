import { db } from "#server/db";
import { pages, projects } from "#server/db/schema";
import { eq } from "drizzle-orm";
import { validateUrl, UrlValidationError } from "../lib/url-validator";
import {
  publishProjectEvent,
  createPageStatusCheckProgressEvent,
  createPageStatusCheckCompleteEvent,
} from "#server/utils/events";
import {
  createBrowserlessContentPayload,
  createBrowserlessPerformancePayload,
  createBrowserlessRequest,
  getBrowserlessMissingConfigMessage,
  isBrowserlessConfigured,
} from "../lib/browserless";

interface RedirectChain {
  statusCode: number | null;
  finalUrl: string;
  redirectChain: string[];
  canonicalUrl: string | null;
  metaRobots: string | null;
  title: string | null;
  robotsBlocked: boolean | null;
  redirectCount: number;
  errorMessage: string | null;
}

interface ProcessPageStatusCheckParams {
  pageId: number;
  projectId?: number;
  index?: number;
  total?: number;
}

function normalizeWebsiteStatusCode(statusCode: number | null | undefined) {
  return Number.isInteger(statusCode) &&
    statusCode !== undefined &&
    statusCode !== null &&
    statusCode >= 200 &&
    statusCode <= 599
    ? statusCode
    : null;
}

function errorMessageFromUnknown(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function parseHtmlAttributes(tag: string) {
  const attributes = new Map<string, string>();
  const attributePattern =
    /([^\s"'=<>`]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;

  while ((match = attributePattern.exec(tag)) !== null) {
    attributes.set(
      match[1]!.toLowerCase(),
      match[2] ?? match[3] ?? match[4] ?? "",
    );
  }

  return attributes;
}

export function extractCanonicalHref(html: string, baseUrl: string) {
  const linkPattern = /<link\b[^>]*>/gi;
  let linkMatch: RegExpExecArray | null;

  while ((linkMatch = linkPattern.exec(html)) !== null) {
    const attributes = parseHtmlAttributes(linkMatch[0]!);
    const rel = attributes.get("rel");
    const href = attributes.get("href");

    if (!rel || !href) continue;
    if (!rel.toLowerCase().split(/\s+/).includes("canonical")) continue;

    try {
      const canonicalUrl = new URL(href, baseUrl);
      if (!["http:", "https:"].includes(canonicalUrl.protocol)) return null;

      return canonicalUrl.toString();
    } catch {
      return null;
    }
  }

  return null;
}

export function extractMetaRobotsContent(html: string) {
  const metaPattern = /<meta\b[^>]*>/gi;
  let metaMatch: RegExpExecArray | null;

  while ((metaMatch = metaPattern.exec(html)) !== null) {
    const attributes = parseHtmlAttributes(metaMatch[0]!);
    const name = attributes.get("name")?.toLowerCase();
    const content = attributes.get("content")?.trim();

    if (!content) continue;
    if (name === "googlebot" || name === "robots") return content;
  }

  return null;
}

const TITLE_MAX_LENGTH = 512;

export function extractTitle(html: string): string | null {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  if (!match) return null;

  // Decode &amp; last so escaped entities (e.g. &amp;lt;) survive intact.
  const decoded = match[1]!
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&(?:apos|#0*39|#x0*27);/gi, "'")
    .replace(/&amp;/gi, "&");

  const normalized = decoded.replace(/\s+/g, " ").trim();
  if (!normalized) return null;

  return normalized.length > TITLE_MAX_LENGTH
    ? normalized.slice(0, TITLE_MAX_LENGTH)
    : normalized;
}

type HtmlIndexSignals = {
  canonicalUrl: string | null;
  metaRobots: string | null;
  title: string | null;
};

async function readHtmlIndexSignals(
  response: Response,
  finalUrl: string,
): Promise<HtmlIndexSignals> {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("text/html")) {
    return { canonicalUrl: null, metaRobots: null, title: null };
  }

  const html = await response.text();

  return {
    canonicalUrl: extractCanonicalHref(html, finalUrl),
    metaRobots: extractMetaRobotsContent(html),
    title: extractTitle(html),
  };
}

function normalizeRobotsPath(path: string) {
  return path.endsWith("*") ? path.slice(0, -1) : path;
}

export function isBlockedByRobotsTxt(robotsTxt: string, url: string) {
  const urlPath = new URL(url).pathname || "/";
  const applicableRules: Array<{
    directive: "allow" | "disallow";
    path: string;
  }> = [];
  let appliesToRankheld = false;

  for (const rawLine of robotsTxt.split(/\r?\n/)) {
    const line = rawLine.split("#", 1)[0]?.trim();
    if (!line) continue;

    const match = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!match) continue;

    const directive = match[1]!.toLowerCase();
    const value = match[2]!.trim();

    if (directive === "user-agent") {
      const agent = value.toLowerCase();
      appliesToRankheld = agent === "*" || agent.includes("rankheld");
      continue;
    }

    if (!appliesToRankheld) continue;
    if (directive !== "allow" && directive !== "disallow") continue;
    if (directive === "disallow" && value === "") continue;

    const rulePath = normalizeRobotsPath(value);
    if (rulePath && urlPath.startsWith(rulePath)) {
      applicableRules.push({
        directive: directive as "allow" | "disallow",
        path: rulePath,
      });
    }
  }

  const mostSpecific = applicableRules.sort(
    (a, b) => b.path.length - a.path.length,
  )[0];

  return mostSpecific?.directive === "disallow";
}

async function readRobotsBlocked(url: string) {
  try {
    const parsedUrl = new URL(url);
    const robotsUrl = `${parsedUrl.origin}/robots.txt`;
    const response = await fetch(robotsUrl, {
      headers: {
        "User-Agent": "RankHeld/1.0 (+https://rankheld.io)",
      },
    });

    if (!response.ok) return false;

    return isBlockedByRobotsTxt(await response.text(), url);
  } catch {
    return null;
  }
}

/**
 * Fetch a URL and track redirect chain
 * For static/server-rendered pages: use fetch with redirect: 'manual'
 */
async function fetchUrlWithRedirectTracking(
  url: string,
  timeoutMs: number = 10000,
): Promise<RedirectChain> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    // Validate initial URL to prevent SSRF (pins IP for TOCTOU protection)
    try {
      await validateUrl(url);
    } catch (error) {
      if (error instanceof UrlValidationError) {
        console.error(
          `[pageStatusCheck] URL validation failed for ${url}: ${error.message}`,
        );
        return {
          statusCode: null,
          finalUrl: url,
          redirectChain: [],
          canonicalUrl: null,
          metaRobots: null,
          title: null,
          robotsBlocked: null,
          redirectCount: 0,
          errorMessage: error.message,
        };
      }
      throw error;
    }

    let currentUrl = url;
    let redirectCount = 0;
    let statusCode: number | null = null;
    let checkedUrlStatusCode: number | null = null;
    const redirectTargets: string[] = [];
    const maxRedirects = 10;

    while (redirectCount < maxRedirects) {
      const response = await fetch(currentUrl, {
        signal: controller.signal,
        redirect: "manual",
        headers: {
          "User-Agent": "RankHeld/1.0 (+https://rankheld.io)",
        },
      });

      statusCode = normalizeWebsiteStatusCode(response.status);
      checkedUrlStatusCode ??= statusCode;

      // Check if it's a redirect status code
      if (
        statusCode !== null &&
        [301, 302, 303, 307, 308].includes(statusCode)
      ) {
        const location = response.headers.get("location");
        if (!location) {
          // No Location header, treat as final response
          return {
            statusCode,
            finalUrl: currentUrl,
            redirectChain: redirectTargets.slice(0, -1),
            canonicalUrl: null,
            metaRobots: null,
            title: null,
            robotsBlocked: null,
            redirectCount,
            errorMessage: null,
          };
        }

        // Resolve relative URLs
        let newUrl: string;
        try {
          newUrl = new URL(location, currentUrl).toString();
        } catch {
          console.error(
            `[pageStatusCheck] Invalid redirect location: ${location}`,
          );
          return {
            statusCode,
            finalUrl: currentUrl,
            redirectChain: redirectTargets.slice(0, -1),
            canonicalUrl: null,
            metaRobots: null,
            title: null,
            robotsBlocked: null,
            redirectCount,
            errorMessage: null,
          };
        }

        // Validate redirect URL to prevent SSRF (pins IP for TOCTOU protection)
        try {
          await validateUrl(newUrl);
        } catch (error) {
          if (error instanceof UrlValidationError) {
            console.error(
              `[pageStatusCheck] Redirect URL validation failed for ${newUrl}: ${error.message}`,
            );
            return {
              statusCode: null,
              finalUrl: currentUrl,
              redirectChain: redirectTargets.slice(0, -1),
              canonicalUrl: null,
              metaRobots: null,
              title: null,
              robotsBlocked: null,
              redirectCount,
              errorMessage: error.message,
            };
          }
          throw error;
        }

        redirectTargets.push(newUrl);
        currentUrl = newUrl;
        redirectCount++;
      } else {
        // Final response (non-redirect status)
        const htmlSignals = await readHtmlIndexSignals(response, currentUrl);
        return {
          statusCode: checkedUrlStatusCode ?? statusCode,
          finalUrl: currentUrl,
          redirectChain: redirectTargets.slice(0, -1),
          canonicalUrl: htmlSignals.canonicalUrl,
          metaRobots: htmlSignals.metaRobots,
          title: htmlSignals.title,
          robotsBlocked: await readRobotsBlocked(currentUrl),
          redirectCount,
          errorMessage:
            statusCode === null
              ? "Fetch returned an invalid HTTP status"
              : null,
        };
      }
    }

    // Max redirects reached
    console.warn(
      `[pageStatusCheck] Max redirects (${maxRedirects}) reached for ${url}`,
    );
    return {
      statusCode: checkedUrlStatusCode ?? statusCode,
      finalUrl: currentUrl,
      redirectChain: redirectTargets.slice(0, -1),
      canonicalUrl: null,
      metaRobots: null,
      title: null,
      robotsBlocked: null,
      redirectCount,
      errorMessage: "Too many redirects",
    };
  } catch (error: unknown) {
    const err = error as Error & { name?: string };
    console.error(`[pageStatusCheck] Error fetching URL ${url}:`, error);

    // Return a timeout or connection error status
    if (err.name === "AbortError") {
      return {
        statusCode: null,
        finalUrl: url,
        redirectChain: [],
        canonicalUrl: null,
        metaRobots: null,
        title: null,
        robotsBlocked: null,
        redirectCount: 0,
        errorMessage: "Request timed out",
      };
    }

    return {
      statusCode: null,
      finalUrl: url,
      redirectChain: [],
      canonicalUrl: null,
      metaRobots: null,
      title: null,
      robotsBlocked: null,
      redirectCount: 0,
      errorMessage: errorMessageFromUnknown(error, "Fetch failed"),
    };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Fetch a URL using Browserless /performance endpoint for CSR pages
 */
/**
 * Fetch the post-render DOM from Browserless `/content` and pull the same
 * index signals out of it that the direct crawl pulls from the static HTML.
 *
 * Best-effort by design: a failure here returns nulls rather than throwing, so
 * the caller's `?? directResult.x` falls back to the static values and a
 * content-endpoint problem cannot fail a status check that otherwise
 * succeeded. The /performance status code is the more important result of the
 * two and is already in hand by the time this runs.
 */
async function fetchRenderedHtmlSignals(
  url: string,
  finalUrl: string,
  signal: AbortSignal,
): Promise<HtmlIndexSignals> {
  const empty: HtmlIndexSignals = {
    canonicalUrl: null,
    metaRobots: null,
    title: null,
  };

  try {
    const contentRequest = createBrowserlessRequest("/content");

    const response = await fetch(contentRequest.url, {
      method: "POST",
      signal,
      headers: {
        "Content-Type": "application/json",
        ...contentRequest.headers,
      },
      body: JSON.stringify(createBrowserlessContentPayload({ url })),
    });

    if (!response.ok) {
      console.warn(
        `[pageStatusCheck] Browserless /content returned ${response.status}; keeping static index signals`,
      );
      return empty;
    }

    const html = await response.text();
    if (!html) return empty;

    return {
      canonicalUrl: extractCanonicalHref(html, finalUrl),
      metaRobots: extractMetaRobotsContent(html),
      title: extractTitle(html),
    };
  } catch (error) {
    // Do not log the URL — it can carry tokens.
    console.warn(
      `[pageStatusCheck] Browserless /content failed; keeping static index signals:`,
      error,
    );
    return empty;
  }
}

async function fetchUrlWithBrowserless(
  url: string,
  timeoutMs: number = 30000,
): Promise<{
  statusCode: number | null;
  finalUrl: string;
  canonicalUrl: string | null;
  metaRobots: string | null;
  title: string | null;
  robotsBlocked: boolean | null;
  errorMessage: string | null;
}> {
  if (!isBrowserlessConfigured()) {
    throw new Error(getBrowserlessMissingConfigMessage());
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    // Validate initial URL to prevent SSRF (pins IP for TOCTOU protection)
    try {
      await validateUrl(url);
    } catch (error) {
      if (error instanceof UrlValidationError) {
        console.error(
          `[pageStatusCheck] URL validation failed for Browserless ${error.message}`,
        );
        return {
          statusCode: null,
          finalUrl: url,
          canonicalUrl: null,
          metaRobots: null,
          title: null,
          robotsBlocked: null,
          errorMessage: error.message,
        };
      }
      throw error;
    }

    const browserlessRequest = createBrowserlessRequest("/performance");

    const response = await fetch(browserlessRequest.url, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...browserlessRequest.headers,
      },
      body: JSON.stringify(createBrowserlessPerformancePayload(url)),
    });

    if (!response.ok) {
      throw new Error(
        `Browserless error: ${response.status} ${response.statusText}`,
      );
    }

    const data = (await response.json()) as {
      data?: { statusCode?: number; finalUrl?: string };
    };

    // Extract status code from performance data
    const statusCode = normalizeWebsiteStatusCode(data.data?.statusCode);
    const finalUrl = data.data?.finalUrl || url;

    // /performance returns Lighthouse data only — no markup — so the index
    // signals have to come from a second call to /content, which returns the
    // DOM after client-side rendering. Without it this whole branch returned
    // nulls for canonicalUrl/metaRobots/title, the caller's `?? directResult`
    // always fell through, and dynamic rendering contributed nothing to the
    // very fields it exists to resolve.
    const rendered = await fetchRenderedHtmlSignals(
      url,
      finalUrl,
      controller.signal,
    );

    return {
      statusCode,
      finalUrl,
      canonicalUrl: rendered.canonicalUrl,
      metaRobots: rendered.metaRobots,
      title: rendered.title,
      // robotsBlocked is derived from robots.txt, not from markup, so a
      // rendered DOM cannot inform it. The direct crawl already computed it
      // and the caller's `??` keeps that value.
      robotsBlocked: null,
      errorMessage:
        statusCode === null
          ? "Browserless response did not include a valid page status code"
          : null,
    };
  } catch (error: unknown) {
    const err = error as Error & { name?: string };
    // Do not log the URL in error messages to avoid token leakage
    console.error(`[pageStatusCheck] Browserless error:`, error);

    if (err.name === "AbortError") {
      return {
        statusCode: null,
        finalUrl: url,
        canonicalUrl: null,
        metaRobots: null,
        title: null,
        robotsBlocked: null,
        errorMessage: "Browserless request timed out",
      };
    }

    return {
      statusCode: null,
      finalUrl: url,
      canonicalUrl: null,
      metaRobots: null,
      title: null,
      robotsBlocked: null,
      errorMessage: errorMessageFromUnknown(
        error,
        "Browserless request failed",
      ),
    };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Resolve rendering mode per page
 * Use page-level override if set, otherwise use project-level default
 */
async function resolveRenderingMode(page: {
  id: number;
  projectId: number;
  renderingMode: string | null;
}): Promise<"static" | "dynamic"> {
  // Page-level override takes precedence
  if (
    page.renderingMode &&
    ["static", "dynamic"].includes(page.renderingMode)
  ) {
    return page.renderingMode as "static" | "dynamic";
  }

  // Fall back to project-level default
  const project = await db.query.projects.findFirst({
    where: eq(projects.id, page.projectId),
  });

  if (project?.renderingMode === "dynamic") {
    return "dynamic";
  }
  if (project?.renderingMode === "auto") {
    // Prefer dynamic checks for unknown rendering mode; fallback logic handles
    // missing Browserless configuration.
    return "dynamic";
  }

  // Default to static
  return "static";
}

/**
 * Main processor for page status checking
 */
export async function processPageStatusCheck(job: {
  data: ProcessPageStatusCheckParams;
}): Promise<{ success: boolean }> {
  const { pageId, projectId, index, total } = job.data;

  console.log(`[pageStatusCheck] Processing status check for page ${pageId}`);

  let effectiveProjectId: number | undefined = projectId;

  try {
    // Load page with project
    const page = await db.query.pages.findFirst({
      where: eq(pages.id, pageId),
      with: { project: true },
    });

    if (!page) {
      throw new Error(`Page ${pageId} not found`);
    }

    effectiveProjectId = projectId ?? page.projectId;

    console.log(`[pageStatusCheck] Checking page: ${page.url}`);

    // Emit progress event if tracking multiple pages
    if (index !== undefined && total !== undefined) {
      const progressEvent = createPageStatusCheckProgressEvent(
        pageId,
        page.url,
        index,
        total,
      );
      await publishProjectEvent(effectiveProjectId, progressEvent);
    }

    // Resolve rendering mode
    const renderingMode = await resolveRenderingMode(page);

    let statusCode: number | null;
    let finalUrl: string;
    let canonicalUrl: string | null;
    let metaRobots: string | null;
    let title: string | null;
    let robotsBlocked: boolean | null;
    let redirectChain: string[];
    let errorMessage: string | null;

    // Always collect website-facing signals without Browserless first.
    const directResult = await fetchUrlWithRedirectTracking(page.url);
    statusCode = directResult.statusCode;
    finalUrl = directResult.finalUrl;
    canonicalUrl = directResult.canonicalUrl;
    metaRobots = directResult.metaRobots;
    title = directResult.title;
    robotsBlocked = directResult.robotsBlocked;
    redirectChain = directResult.redirectChain;
    errorMessage = directResult.errorMessage;

    if (renderingMode === "dynamic") {
      console.log(
        `[pageStatusCheck] Running Browserless enhancement for CSR page: ${page.url}`,
      );

      if (!isBrowserlessConfigured()) {
        console.warn(
          `[pageStatusCheck] Browserless not configured, keeping static fetch result`,
        );
      } else {
        try {
          const browserlessResult = await fetchUrlWithBrowserless(page.url);
          const directCrawlReturnedHttpStatus =
            directResult.statusCode !== null;

          if (!directCrawlReturnedHttpStatus) {
            statusCode = browserlessResult.statusCode;
            finalUrl = browserlessResult.finalUrl || finalUrl;
            errorMessage = browserlessResult.errorMessage;
          }

          canonicalUrl = browserlessResult.canonicalUrl ?? canonicalUrl;
          metaRobots = browserlessResult.metaRobots ?? metaRobots;
          title = browserlessResult.title ?? title;
          robotsBlocked = browserlessResult.robotsBlocked ?? robotsBlocked;
        } catch {
          console.error(
            `[pageStatusCheck] Browserless failed, keeping static fetch result`,
          );
        }
      }
    }

    const now = new Date();
    const pageUpdate: {
      statusCode?: number | null;
      canonicalUrl?: string | null;
      metaRobots?: string | null;
      title?: string | null;
      robotsBlocked?: boolean | null;
      lastStatusCheckAt: Date;
      updatedAt: Date;
    } = {
      lastStatusCheckAt: now,
      updatedAt: now,
    };

    if (statusCode !== null) {
      Object.assign(pageUpdate, {
        statusCode,
        canonicalUrl,
        metaRobots,
        title,
        robotsBlocked,
      });
    }

    // Keep the last successful website-facing signals when this run only has a technical crawl error.
    await db
      .update(pages)
      .set(pageUpdate)
      .where(eq(pages.id, pageId))
      .execute();

    console.log(
      statusCode === null
        ? `[pageStatusCheck] Updated page ${pageId} status check timestamp after technical failure`
        : `[pageStatusCheck] Updated page ${pageId} with status ${statusCode}`,
    );

    // Append page_state_events entry with event_type='status_changed'
    const { pageStateEvents } = await import("#server/db/schema.postgres");
    await db
      .insert(pageStateEvents)
      .values({
        pageId,
        projectId: effectiveProjectId,
        statusCode,
        finalUrl,
        redirectChain,
        canonicalUrl,
        metaRobots,
        robotsBlocked,
        errorMessage: statusCode === null ? errorMessage : null,
      })
      .execute();

    console.log(
      `[pageStatusCheck] Recorded status_changed event for page ${pageId}`,
    );

    // Emit completion event with summary
    const completeEvent = createPageStatusCheckCompleteEvent(
      pageId,
      page.url,
      statusCode,
      finalUrl,
      renderingMode,
    );
    await publishProjectEvent(effectiveProjectId, completeEvent);

    return {
      success: true,
    };
  } catch (error: unknown) {
    const err = error as Error;
    console.error(`[pageStatusCheck] Error processing page ${pageId}:`, error);

    // Log error event
    try {
      if (effectiveProjectId !== undefined) {
        const { pageStateEvents } = await import("#server/db/schema.postgres");
        await db
          .insert(pageStateEvents)
          .values({
            pageId,
            projectId: effectiveProjectId,
            errorMessage: err.message,
          })
          .execute();
      }
    } catch (eventError) {
      console.error(
        `[pageStatusCheck] Failed to record error event:`,
        eventError,
      );
    }

    // Re-throw for retry logic
    throw error;
  }
}
