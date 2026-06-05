import { db, dialect } from "#server/db";
import { pages, projects } from "#server/db/schema";
import { eq } from "drizzle-orm";
import { validateUrl, UrlValidationError } from "../lib/url-validator";
import {
  publishProjectEvent,
  createPageStatusCheckProgressEvent,
  createPageStatusCheckCompleteEvent,
} from "#server/utils/events";
import {
  createBrowserlessRequest,
  getBrowserlessMissingConfigMessage,
  isBrowserlessConfigured,
} from "../lib/browserless";

interface RedirectChain {
  statusCode: number;
  finalUrl: string;
  canonicalUrl: string | null;
  redirectCount: number;
}

interface ProcessPageStatusCheckParams {
  pageId: number;
  projectId?: number;
  index?: number;
  total?: number;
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

async function readCanonicalUrl(response: Response, finalUrl: string) {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("text/html")) return null;

  return extractCanonicalHref(await response.text(), finalUrl);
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
          statusCode: 400, // Bad Request
          finalUrl: url,
          canonicalUrl: null,
          redirectCount: 0,
        };
      }
      throw error;
    }

    let currentUrl = url;
    let redirectCount = 0;
    let statusCode = 0;
    const maxRedirects = 10;

    while (redirectCount < maxRedirects) {
      const response = await fetch(currentUrl, {
        signal: controller.signal,
        redirect: "manual",
        headers: {
          "User-Agent": "RankHeld/1.0 (+https://rankheld.io)",
        },
      });

      statusCode = response.status;

      // Check if it's a redirect status code
      if ([301, 302, 303, 307, 308].includes(statusCode)) {
        const location = response.headers.get("location");
        if (!location) {
          // No Location header, treat as final response
          return {
            statusCode,
            finalUrl: currentUrl,
            canonicalUrl: null,
            redirectCount,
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
            canonicalUrl: null,
            redirectCount,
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
              statusCode: 400, // Bad Request
              finalUrl: currentUrl,
              canonicalUrl: null,
              redirectCount,
            };
          }
          throw error;
        }

        currentUrl = newUrl;
        redirectCount++;
      } else {
        // Final response (non-redirect status)
        return {
          statusCode,
          finalUrl: currentUrl,
          canonicalUrl: await readCanonicalUrl(response, currentUrl),
          redirectCount,
        };
      }
    }

    // Max redirects reached
    console.warn(
      `[pageStatusCheck] Max redirects (${maxRedirects}) reached for ${url}`,
    );
    return {
      statusCode,
      finalUrl: currentUrl,
      canonicalUrl: null,
      redirectCount,
    };
  } catch (error: unknown) {
    const err = error as Error & { name?: string };
    console.error(`[pageStatusCheck] Error fetching URL ${url}:`, error);

    // Return a timeout or connection error status
    if (err.name === "AbortError") {
      return {
        statusCode: 408, // Request Timeout
        finalUrl: url,
        canonicalUrl: null,
        redirectCount: 0,
      };
    }

    return {
      statusCode: 0, // Unknown error
      finalUrl: url,
      canonicalUrl: null,
      redirectCount: 0,
    };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Fetch a URL using Browserless /performance endpoint for CSR pages
 */
async function fetchUrlWithBrowserless(
  url: string,
  timeoutMs: number = 30000,
): Promise<{
  statusCode: number;
  finalUrl: string;
  canonicalUrl: string | null;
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
          statusCode: 400, // Bad Request
          finalUrl: url,
          canonicalUrl: null,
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
      body: JSON.stringify({
        url,
      }),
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
    const statusCode = data.data?.statusCode || 200;
    const finalUrl = data.data?.finalUrl || url;

    return {
      statusCode,
      finalUrl,
      canonicalUrl: null,
    };
  } catch (error: unknown) {
    const err = error as Error & { name?: string };
    // Do not log the URL in error messages to avoid token leakage
    console.error(`[pageStatusCheck] Browserless error:`, error);

    if (err.name === "AbortError") {
      return {
        statusCode: 408, // Request Timeout
        finalUrl: url,
        canonicalUrl: null,
      };
    }

    return {
      statusCode: 0, // Unknown error
      finalUrl: url,
      canonicalUrl: null,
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

    let statusCode: number;
    let finalUrl: string;
    let canonicalUrl: string | null;

    // Check based on rendering mode
    if (renderingMode === "dynamic") {
      console.log(
        `[pageStatusCheck] Using Browserless for CSR page: ${page.url}`,
      );

      if (!isBrowserlessConfigured()) {
        console.warn(
          `[pageStatusCheck] Browserless not configured, falling back to static check`,
        );
        const redirectChain = await fetchUrlWithRedirectTracking(page.url);
        statusCode = redirectChain.statusCode;
        finalUrl = redirectChain.finalUrl;
        canonicalUrl = redirectChain.canonicalUrl;
      } else {
        try {
          const browserlessResult = await fetchUrlWithBrowserless(page.url);
          statusCode = browserlessResult.statusCode;
          finalUrl = browserlessResult.finalUrl;
          canonicalUrl = browserlessResult.canonicalUrl;
        } catch {
          console.error(
            `[pageStatusCheck] Browserless failed, falling back to static check`,
          );
          const redirectChain = await fetchUrlWithRedirectTracking(page.url);
          statusCode = redirectChain.statusCode;
          finalUrl = redirectChain.finalUrl;
          canonicalUrl = redirectChain.canonicalUrl;
        }
      }
    } else {
      // Static/server-rendered: use fetch with manual redirect handling
      console.log(
        `[pageStatusCheck] Using static fetch for SSR page: ${page.url}`,
      );
      const redirectChain = await fetchUrlWithRedirectTracking(page.url);
      statusCode = redirectChain.statusCode;
      finalUrl = redirectChain.finalUrl;
      canonicalUrl = redirectChain.canonicalUrl;
    }

    const now = new Date();

    // Update pages table with status and final URL
    await db
      .update(pages)
      .set({
        statusCode,
        canonicalUrl,
        lastStatusCheckAt: now,
        updatedAt: now,
      })
      .where(eq(pages.id, pageId))
      .execute();

    console.log(
      `[pageStatusCheck] Updated page ${pageId} with status ${statusCode}`,
    );

    // Append page_state_events entry with event_type='status_changed'
    if (dialect === "postgres") {
      const { pageStateEvents } = await import("#server/db/schema.postgres");
      await db
        .insert(pageStateEvents)
        .values({
          pageId,
          projectId: effectiveProjectId,
          statusCode,
          finalUrl,
          canonicalUrl,
        })
        .execute();
    }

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
      if (effectiveProjectId !== undefined && dialect === "postgres") {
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
