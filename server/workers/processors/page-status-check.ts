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
import {
  extractPageSignals,
  type PageSignals,
} from "#server/services/crawl/extract-page-signals";
import {
  clearedPageSignalColumns,
  mergeRenderedSignals,
  pageSignalColumns,
} from "#server/services/crawl/page-signal-columns";
import { isAllowed, parseRobotsTxt } from "#server/services/crawl/robots-txt";
import {
  publishProjectEvent,
  createPageStatusCheckProgressEvent,
  createPageStatusCheckCompleteEvent,
} from "#server/services/events/project-events";
import { isBrowserlessConfigured, renderContent } from "../lib/browserless";
import { storedPageCheckError } from "~~/shared/utils/page-check-error";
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

/** A rendered document is read up to the same size as a fetched one. */
const MAX_RENDERED_LENGTH = 1_048_576;

/** The page's host with and without `www.`: links to either are internal. */
function siteHosts(url: string): string[] {
  const host = new URL(url).hostname.replace(/^www\./, "");
  return [host, `www.${host}`];
}

interface PageFetchResult {
  /** First response of the page URL. */
  statusCode: number | null;
  /** Last response of the chain; `null` when the chain never ended. */
  finalStatusCode: number | null;
  finalUrl: string;
  redirectChain: SafeFetchHop[];
  redirectCount: number;
  /** The URL answered with a redirect, so it has no document of its own. */
  redirected: boolean;
  /** Only when the page was really read: 2xx, HTML, body parsed. */
  signals: PageSignals | null;
  /** Of every check that got a response; `null` without one. */
  transport: {
    responseTimeMs: number | null;
    contentType: string | null;
    contentBytes: number | null;
  } | null;
  /** The final response's headers, for reading the rendered document. */
  headers: Headers;
  robotsTags: string[];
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
  // A 3xx is a redirect even when the chain stops there (no Location, or a
  // target that may not be fetched): the URL still has no document of its own.
  const redirected =
    result.hops.length > 1 ||
    (statusCode !== null && statusCode >= 300 && statusCode < 400);
  // The document at the end of a redirect is the target's, not this URL's.
  const read =
    answered &&
    !redirected &&
    isSuccessStatus(finalStatusCode) &&
    isHtmlContentType(result.contentType) &&
    result.body !== null;
  const signals = read
    ? extractPageSignals({
        body: result.body!,
        headers: result.headers,
        robotsTags: result.robotsTags,
        finalUrl: result.finalUrl,
        truncated: result.truncated,
        siteHosts: siteHosts(url),
      })
    : null;

  return {
    statusCode,
    finalStatusCode,
    finalUrl: result.finalUrl,
    redirectChain: result.hops.length > 1 ? result.hops : [],
    redirectCount: Math.max(result.hops.length - 1, 0),
    redirected,
    // A document nothing could be read from must not erase stored signals.
    signals: signals?.parseFailed ? null : signals,
    transport:
      result.hops.length > 0
        ? {
            responseTimeMs: result.responseTimeMs,
            contentType: result.contentType,
            contentBytes: result.body === null ? null : result.bytesRead,
          }
        : null,
    headers: result.headers,
    robotsTags: result.robotsTags,
    robotsBlocked: answered ? await readRobotsBlocked(result.finalUrl) : null,
    // A code, never the failure's text: that can name internal hosts and
    // addresses.
    errorMessage: result.error
      ? storedPageCheckError(
          result.error.code,
          /^Redirect loop at (\S+)$/.exec(result.error.message)?.[1],
        )
      : statusCode === null
        ? storedPageCheckError("INVALID_STATUS")
        : null,
  };
}

/**
 * Post-render DOM, read like the static one. Best-effort: `null` keeps the
 * static values, so a content-endpoint problem cannot fail a status check that
 * otherwise succeeded.
 */
async function fetchRenderedHtmlSignals(
  url: string,
  page: { finalUrl: string; headers: Headers; robotsTags: string[] },
): Promise<PageSignals | null> {
  try {
    const { html } = await renderContent(url);
    if (!html) return null;
    const signals = extractPageSignals({
      body: html.slice(0, MAX_RENDERED_LENGTH),
      headers: page.headers,
      robotsTags: page.robotsTags,
      finalUrl: page.finalUrl,
      truncated: html.length > MAX_RENDERED_LENGTH,
      siteHosts: siteHosts(url),
    });
    return signals.parseFailed ? null : signals;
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
          const rendered = await fetchRenderedHtmlSignals(page.url, direct);
          if (rendered) signals = mergeRenderedSignals(signals, rendered);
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
      ...(signals && {
        ...pageSignalColumns(signals),
        signalsCheckedAt: now,
      }),
      // What an earlier check read here, or read at the target, goes.
      ...(direct.redirected && clearedPageSignalColumns()),
      ...direct.transport,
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
      canonicalUrl: signals?.canonicalHtml ?? null,
      metaRobots: signals?.metaRobots ?? null,
      xRobotsTag: signals?.xRobotsTag ?? null,
      responseTimeMs: direct.transport?.responseTimeMs ?? null,
      wordCount: signals?.wordCount ?? null,
      // Null means the page was not read; a page read without a title is "".
      title: signals ? (signals.title?.trim() ?? "") : null,
      // The same rule for the rest: unread is null, read-but-absent is "" or [].
      metaDescription: signals ? (signals.metaDescription?.trim() ?? "") : null,
      h1Texts: signals ? signals.h1Texts : null,
      imagesMissingAlt: signals?.imagesMissingAlt ?? null,
      contentHash: signals?.mainContentHash ?? null,
      mainWordCount: signals?.mainWordCount ?? null,
      contentInternalLinkCount: signals?.mainInternalLinkCount ?? null,
      frameHash: signals?.frameHash ?? null,
      frameInternalLinkCount: signals?.frameInternalLinkCount ?? null,
      extractionVersion: signals?.extractionVersion ?? null,
      headingSequence: signals?.headingSequence ?? null,
      h1Count: signals?.h1Count ?? null,
      imageCount: signals?.imageCount ?? null,
      // Read-but-absent is "", so a header that appears or goes can be seen.
      canonicalHeader: signals ? (signals.canonicalHeader ?? "") : null,
      internalLinkCount: signals?.internalLinkCount ?? null,
      externalLinkCount: signals?.externalLinkCount ?? null,
      htmlTruncated: signals?.truncated ?? null,
      contentType: direct.transport?.contentType ?? null,
      contentBytes: direct.transport?.contentBytes ?? null,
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
    log.error({ err: error }, "page status check failed");

    // Log error event
    try {
      if (effectiveProjectId !== undefined) {
        await recordPageStatusEvent({
          pageId,
          projectId: effectiveProjectId,
          errorMessage: storedPageCheckError("CHECK_FAILED"),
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
