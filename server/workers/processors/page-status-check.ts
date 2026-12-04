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
  isHtmlContentType,
  ROBOTS_TXT_MAX_BYTES,
  safeFetch,
  type SafeFetchHop,
} from "#server/infra/outbound/safe-fetch";
import { isAllowed, parseRobotsTxt } from "#server/services/crawl/robots-txt";
import {
  publishProjectEvent,
  createPageStatusCheckProgressEvent,
  createPageStatusCheckCompleteEvent,
} from "#server/services/events/project-events";
import { isBrowserlessConfigured, renderContent } from "../lib/browserless";
/**
 * The fetch/Browserless helpers below are module-level and see no job, so they
 * log through the component logger; the processor rebinds `log` to the
 * job-scoped one. Names deliberately match so the level choice reads the same
 * in both halves of the file.
 */
const log = componentLogger("pageStatusCheck");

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

function isSuccessStatus(statusCode: number | null) {
  return statusCode !== null && statusCode >= 200 && statusCode <= 299;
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

function readHtmlIndexSignals(
  html: string,
  finalUrl: string,
): HtmlIndexSignals {
  return {
    canonicalUrl: extractCanonicalHref(html, finalUrl),
    metaRobots: extractMetaRobotsContent(html),
    title: extractTitle(html),
  };
}

/**
 * Whether Googlebot may fetch `url`; `null` when robots.txt could not be
 * reached, so the stored answer stays.
 */
// Exported for tests only.
export async function readRobotsBlocked(url: string): Promise<boolean | null> {
  const isSuccess = ({ status }: { status: number }) => isSuccessStatus(status);
  const result = await safeFetch(new URL("/robots.txt", url).href, {
    maxBytes: ROBOTS_TXT_MAX_BYTES,
    readBody: isSuccess,
  });

  // A redirect chain that never ends means there is no robots.txt (RFC 9309).
  const code = result.error?.code;
  if (code === "TOO_MANY_REDIRECTS" || code === "REDIRECT_LOOP") return false;
  if (result.error) return null;

  const status = result.finalStatus ?? 0;
  if (status >= 500) return null;
  if (result.body === null) return false;

  let text = result.body.toString("utf8");
  // A cut file ends in half a line, which could read as a broader rule.
  if (result.truncated) text = text.slice(0, text.lastIndexOf("\n") + 1);

  return !isAllowed(parseRobotsTxt(text), ["googlebot"], url);
}

const X_ROBOTS_TAG_MAX_LENGTH = 512;

interface PageFetchResult {
  /** First response of the page URL. */
  statusCode: number | null;
  /** Last response of the chain; `null` when the chain never ended. */
  finalStatusCode: number | null;
  finalUrl: string;
  redirectChain: SafeFetchHop[];
  redirectCount: number;
  /** Only when the page was really read: 2xx, HTML, body in hand. */
  signals: (HtmlIndexSignals & { xRobotsTag: string | null }) | null;
  robotsBlocked: boolean | null;
  errorMessage: string | null;
}

async function fetchPage(url: string): Promise<PageFetchResult> {
  const result = await safeFetch(url);
  if (result.error) {
    log.warn(
      { url, code: result.error.code, reason: result.error.message },
      "URL fetch failed",
    );
  }

  const statusCode = normalizeWebsiteStatusCode(result.firstStatus);
  const finalStatusCode = normalizeWebsiteStatusCode(result.finalStatus);
  const answered = result.error === null && finalStatusCode !== null;
  const read =
    answered &&
    isSuccessStatus(finalStatusCode) &&
    isHtmlContentType(result.contentType) &&
    result.body !== null;

  return {
    statusCode,
    finalStatusCode,
    finalUrl: result.finalUrl,
    redirectChain: result.hops.length > 1 ? result.hops : [],
    redirectCount: Math.max(result.hops.length - 1, 0),
    signals: read
      ? {
          ...readHtmlIndexSignals(
            result.body!.toString("utf8"),
            result.finalUrl,
          ),
          xRobotsTag:
            result.headers
              .get("x-robots-tag")
              ?.slice(0, X_ROBOTS_TAG_MAX_LENGTH) ?? null,
        }
      : null,
    robotsBlocked: answered ? await readRobotsBlocked(result.finalUrl) : null,
    errorMessage:
      result.error?.message ??
      (statusCode === null ? "Fetch returned an invalid HTTP status" : null),
  };
}

/**
 * Post-render DOM, read like the static one. Best-effort: `null` keeps the
 * static values, so a content-endpoint problem cannot fail a status check that
 * otherwise succeeded.
 */
async function fetchRenderedHtmlSignals(
  url: string,
  finalUrl: string,
): Promise<HtmlIndexSignals | null> {
  try {
    const { html } = await renderContent(url);
    return html ? readHtmlIndexSignals(html, finalUrl) : null;
  } catch (error) {
    // Do not log the URL, it can carry tokens.
    log.warn(
      { err: error },
      "Browserless rendering failed; keeping static index signals",
    );
    return null;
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

    // Always collect website-facing signals without Browserless first.
    const direct = await fetchPage(page.url);
    const { redirectChain, finalStatusCode, robotsBlocked } = direct;
    // Nobody counted the redirects of a page only the browser reached.
    const redirectCount =
      direct.statusCode === null ? null : direct.redirectCount;
    const { statusCode, finalUrl, errorMessage } = direct;
    let { signals } = direct;

    if (renderingMode === "dynamic") {
      if (!isBrowserlessConfigured()) {
        log.warn(
          "Browserless is not configured; keeping the static fetch result",
        );
      } else {
        log.debug(
          { url: page.url },
          "running Browserless enhancement for a client-rendered page",
        );

        // Rendering an error page would store its title as the page's. The
        // status always comes from the static fetch.
        if (signals) {
          const rendered = await fetchRenderedHtmlSignals(page.url, finalUrl);
          if (rendered) {
            signals = {
              canonicalUrl: rendered.canonicalUrl ?? signals.canonicalUrl,
              metaRobots: rendered.metaRobots ?? signals.metaRobots,
              title: rendered.title ?? signals.title,
              xRobotsTag: signals.xRobotsTag,
            };
          }
        }
      }
    }

    const now = new Date();
    // A run that did not read the page keeps the stored signals.
    await updatePageAfterStatusCheck(pageId, {
      ...(statusCode !== null && {
        statusCode,
        finalStatusCode,
        finalUrl,
        redirectCount,
      }),
      ...(signals && { ...signals, signalsCheckedAt: now }),
      ...(robotsBlocked !== null && { robotsBlocked }),
      lastStatusCheckAt: now,
      updatedAt: now,
    });

    log.debug(
      { statusCode },
      statusCode === null
        ? "recorded a technical failure against the page"
        : "updated page status",
    );

    // Append page_state_events entry with event_type='status_changed'.
    // `errorMessage` is persisted whether or not a status code came back: a
    // redirect loop has a first status and a reason.
    await recordPageStatusEvent({
      pageId,
      projectId: effectiveProjectId,
      statusCode,
      finalStatusCode,
      finalUrl,
      redirectChain,
      redirectCount,
      canonicalUrl: signals?.canonicalUrl ?? null,
      metaRobots: signals?.metaRobots ?? null,
      xRobotsTag: signals?.xRobotsTag ?? null,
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
