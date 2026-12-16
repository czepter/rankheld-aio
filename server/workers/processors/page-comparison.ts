import { safeFetch } from "#server/infra/outbound/safe-fetch";
import { ServiceError } from "#server/services/errors";
import {
  runPageComparison,
  type FetchedPage,
  type RunDeps,
} from "#server/services/page-comparison/run";
import { FETCH_TIMEOUT_MS } from "#server/services/page-comparison/limits";
import { componentLogger } from "#server/infra/logger";

import { isBrowserlessConfigured, renderContent } from "../lib/browserless";
import { measureUrl } from "../lib/cwv-measure";
import { missingRow, toJobError } from "../lib/job-failures";
import { jobLogger } from "../lib/job-logger";

const log = componentLogger("pageComparison");

interface PageComparisonJob {
  data: unknown;
  id?: string;
  attemptsMade?: number;
  opts?: { attempts?: number };
}

/** BullMQ counts a failure in `attemptsMade` only after the processor threw. */
const isLastAttempt = (job: PageComparisonJob) =>
  (job.attemptsMade ?? 0) + 1 >= (job.opts?.attempts ?? 1);

async function fetchPage(
  url: string,
  signal: AbortSignal,
): Promise<FetchedPage> {
  const result = await safeFetch(url, { timeoutMs: FETCH_TIMEOUT_MS, signal });
  if (result.error) {
    log.warn({ url, code: result.error.code }, "comparison fetch failed");
  }
  return {
    status: result.firstStatus,
    finalStatus: result.finalStatus,
    finalUrl: result.finalUrl,
    headers: result.headers,
    body: result.body ?? Buffer.alloc(0),
    truncated: result.truncated,
    redirectCount: Math.max(result.hops.length - 1, 0),
    robotsTags: result.robotsTags,
    responseTimeMs: result.responseTimeMs,
    error: result.error ? { code: result.error.code } : null,
  };
}

function realDeps(): RunDeps {
  const browser = isBrowserlessConfigured();
  return {
    fetchPage,
    renderPage: browser
      ? async (url, signal) => {
          const { html } = await renderContent(url, { signal });
          return html ? { html } : null;
        }
      : null,
    measure: browser
      ? (url, device, signal) => measureUrl(url, device, { signal })
      : null,
    now: () => new Date(),
  };
}

/**
 * One Seitenvergleich. The run keeps its progress in the page rows, so a retry
 * continues with the pages that are not finished.
 */
export async function processPageComparison(job: PageComparisonJob) {
  const { comparisonId } = job.data as {
    comparisonId: number;
    projectId: number;
  };
  const jobLog = jobLogger(job).child({ comparisonId });

  try {
    const result = await runPageComparison(comparisonId, realDeps(), {
      lastAttempt: isLastAttempt(job),
    });
    jobLog.info({ status: result.status }, "page comparison finished");
    return result;
  } catch (error) {
    if (error instanceof ServiceError && error.statusCode === 404) {
      throw missingRow(`Page comparison ${comparisonId} not found`);
    }
    jobLog.warn({ err: error }, "page comparison run failed");
    throw toJobError(error);
  }
}
