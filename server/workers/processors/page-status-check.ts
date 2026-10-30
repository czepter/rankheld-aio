import {
  loadPageForStatusCheck,
  recordPageStatusEvent,
  resolveRenderingModeForPage,
  updatePageAfterStatusCheck,
} from "#server/services/pages/status-check";
import { missingRow, toJobError } from "../lib/job-failures";
import { componentLogger } from "#server/infra/logger";
import { jobLogger } from "../lib/job-logger";

import {
  validateUrl,
  fetchWithRedirectValidation,
  UrlValidationError,
} from "../lib/url-validator";
import {
  publishProjectEvent,
  createPageStatusCheckProgressEvent,
  createPageStatusCheckCompleteEvent,
} from "#server/services/events/project-events";
import {
  createBrowserlessContentPayload,
  BROWSERLESS_PERFORMANCE_TIMEOUT_MS,
  createBrowserlessPerformancePayload,
  createBrowserlessRequest,
  getBrowserlessMissingConfigMessage,
  isBrowserlessConfigured,
} from "../lib/browserless";
/**
 * The fetch/Browserless helpers below are module-level and see no job, so they
 * log through the component logger; the processor rebinds `log` to the
 * job-scoped one. Names deliberately match so the level choice reads the same
 * in both halves of the file.
 */
const log = componentLogger("pageStatusCheck");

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

const ROBOTS_TXT_MAX_BYTES = 512 * 1024;

// Exported for tests only.
export async function readRobotsBlocked(url: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const parsedUrl = new URL(url);
    const robotsUrl = `${parsedUrl.origin}/robots.txt`;
    // Validated + IP-pinned at every redirect hop (SSRF guard).
    const response = await fetchWithRedirectValidation(robotsUrl, {
      headers: {
        "User-Agent": "RankHeld/1.0 (+https://rankheld.io)",
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      await response.body?.cancel();
      return false;
    }

    // Bounded read: robots.txt is small, an oversize body is treated as unknown.
    const reader = response.body?.getReader();
    if (!reader) return false;
    const chunks: Uint8Array[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > ROBOTS_TXT_MAX_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }

    return isBlockedByRobotsTxt(Buffer.concat(chunks).toString("utf8"), url);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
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
        log.warn(
          { url, reason: error.message },
          "URL failed validation before fetch",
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
          log.warn({ location }, "redirect Location header did not parse");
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
            log.warn(
              { url: newUrl, reason: error.message },
              "redirect target failed validation",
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
    log.warn({ url, maxRedirects }, "redirect limit reached");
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
    log.warn({ err: error, url }, "URL fetch failed");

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
      log.warn(
        { status: response.status },
        "Browserless /content refused; keeping static index signals",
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
    log.warn(
      { err: error },
      "Browserless /content failed; keeping static index signals",
    );
    return empty;
  }
}

async function fetchUrlWithBrowserless(
  url: string,
  timeoutMs: number = BROWSERLESS_PERFORMANCE_TIMEOUT_MS,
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
        log.warn(
          { reason: error.message },
          "URL failed validation before Browserless fetch",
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
    log.warn({ err: error }, "Browserless fetch failed");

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
 * Main processor for page status checking
 */
export async function processPageStatusCheck(job: {
  data: ProcessPageStatusCheckParams;
}): Promise<{ success: boolean }> {
  const { pageId, projectId, index, total } = job.data;

  const log = jobLogger(job).child({ pageId, projectId });

  let effectiveProjectId: number | undefined = projectId;

  try {
    // Load page with project
    const page = await loadPageForStatusCheck(pageId);

    if (!page) {
      // Dead-letter: a deleted page never comes back, so the three retries
      // this job used to burn were guaranteed to fail identically.
      throw missingRow(`Page ${pageId} not found`);
    }

    effectiveProjectId = projectId ?? page.projectId;

    log.debug({ url: page.url, index, total }, "checking page");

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
    const renderingMode = await resolveRenderingModeForPage(page);

    let statusCode: number | null;
    let finalUrl: string;
    let canonicalUrl: string | null;
    let metaRobots: string | null;
    let title: string | null;
    let robotsBlocked: boolean | null;
    let errorMessage: string | null;

    // Always collect website-facing signals without Browserless first.
    const directResult = await fetchUrlWithRedirectTracking(page.url);
    statusCode = directResult.statusCode;
    finalUrl = directResult.finalUrl;
    canonicalUrl = directResult.canonicalUrl;
    metaRobots = directResult.metaRobots;
    title = directResult.title;
    robotsBlocked = directResult.robotsBlocked;
    const redirectChain = directResult.redirectChain;
    errorMessage = directResult.errorMessage;

    if (renderingMode === "dynamic") {
      log.debug(
        { url: page.url },
        "running Browserless enhancement for a client-rendered page",
      );

      if (!isBrowserlessConfigured()) {
        log.warn(
          "Browserless is not configured; keeping the static fetch result",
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
          log.warn("Browserless failed; keeping the static fetch result");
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
    await updatePageAfterStatusCheck(pageId, pageUpdate);

    log.debug(
      { statusCode },
      statusCode === null
        ? "recorded a technical failure against the page"
        : "updated page status",
    );

    // Append page_state_events entry with event_type='status_changed'
    //
    // `errorMessage` is persisted whether or not a status code came back.
    // It used to be `statusCode === null ? errorMessage : null`, which threw
    // away every message produced by a run that still had a status code —
    // "Too many redirects" above all, since that path deliberately returns
    // the FIRST hop's code alongside the message. A page stuck in a redirect
    // loop therefore recorded a clean 301 and no reason, and looked healthy.
    await recordPageStatusEvent({
      pageId,
      projectId: effectiveProjectId,
      statusCode,
      finalUrl,
      redirectChain,
      canonicalUrl,
      metaRobots,
      robotsBlocked,
      errorMessage,
    });

    log.debug("recorded status_changed event");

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
    log.error({ err: error }, "page status check failed");

    // Log error event
    try {
      if (effectiveProjectId !== undefined) {
        await recordPageStatusEvent({
          pageId,
          projectId: effectiveProjectId,
          errorMessage: err.message,
        });
      }
    } catch (eventError) {
      log.error({ err: eventError }, "failed to record the error event");
    }

    // Rethrow, but let `toJobError` decide whether BullMQ should retry: a
    // missing page or a permanently invalid URL can never succeed on a
    // second attempt.
    throw toJobError(error);
  }
}
