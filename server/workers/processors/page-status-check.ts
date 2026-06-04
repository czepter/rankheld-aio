import { db } from "#server/db";
import { pages, projects, pageStateEvents } from "#server/db/schema.postgres";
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
  redirectCount: number;
}

interface ProcessPageStatusCheckParams {
  pageId: number;
  projectId?: number;
  index?: number;
  total?: number;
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
        redirectCount: 0,
      };
    }

    return {
      statusCode: 0, // Unknown error
      finalUrl: url,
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
    };
  } catch (error: unknown) {
    const err = error as Error & { name?: string };
    // Do not log the URL in error messages to avoid token leakage
    console.error(`[pageStatusCheck] Browserless error:`, error);

    if (err.name === "AbortError") {
      return {
        statusCode: 408, // Request Timeout
        finalUrl: url,
      };
    }

    return {
      statusCode: 0, // Unknown error
      finalUrl: url,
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
      } else {
        try {
          const browserlessResult = await fetchUrlWithBrowserless(page.url);
          statusCode = browserlessResult.statusCode;
          finalUrl = browserlessResult.finalUrl;
        } catch {
          console.error(
            `[pageStatusCheck] Browserless failed, falling back to static check`,
          );
          const redirectChain = await fetchUrlWithRedirectTracking(page.url);
          statusCode = redirectChain.statusCode;
          finalUrl = redirectChain.finalUrl;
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
    }

    const now = new Date();

    // Update pages table with status and final URL
    await db
      .update(pages)
      .set({
        statusCode,
        lastStatusCheckAt: now,
        updatedAt: now,
      })
      .where(eq(pages.id, pageId))
      .execute();

    console.log(
      `[pageStatusCheck] Updated page ${pageId} with status ${statusCode}`,
    );

    // Append page_state_events entry with event_type='status_changed'
    await db
      .insert(pageStateEvents)
      .values({
        pageId,
        projectId: effectiveProjectId,
        statusCode,
        finalUrl,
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
