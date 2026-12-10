// Runs Lighthouse against a browser this process drives, so that every request
// can be judged before it is sent. What this does and does not cover is
// recorded in docs/architecture/decisions/ADR-011.

import { Fetcher } from "lighthouse/core/gather/fetcher.js";
import { navigationGather } from "lighthouse/core/gather/navigation-runner.js";
import { Runner } from "lighthouse/core/runner.js";
import puppeteer, { type Browser } from "puppeteer-core";

import { safeFetch, type SafeFetch } from "#server/infra/outbound/safe-fetch";
import { resolveAll, type Resolve } from "#server/infra/outbound/url-policy";

import { createRequestGuard } from "./browser-render";

/** Source maps are the largest thing Lighthouse asks for itself. */
const MAX_RESOURCE_BYTES = 10 * 1024 * 1024;

const CLOSE_TIMEOUT_MS = 5_000;

export type LighthouseJob = {
  /** WebSocket address of the browser. */
  endpoint: string;
  headers: Record<string, string>;
  url: string;
  config: Record<string, unknown>;
};

type ResourceResponse = {
  status: number | null;
  content: string | null;
  headers: Record<string, string> | null;
};

/**
 * What Lighthouse reads on its own: `robots.txt`, `llms.txt`, source maps. It
 * asks the browser to load these over the DevTools protocol, and such a load is
 * never paused, so they are fetched here instead.
 */
export function createResourceFetch(fetchUrl: SafeFetch) {
  return async function fetchResource(
    url: string,
    { timeout }: { timeout: number } = { timeout: 2_000 },
  ): Promise<ResourceResponse> {
    const response = await fetchUrl(url, {
      timeoutMs: timeout,
      maxBytes: MAX_RESOURCE_BYTES,
      readBody: ({ status }) => status >= 200 && status < 300,
    });
    // Half a file would be audited as if it were the whole one.
    if (response.error || response.truncated) {
      return { status: null, content: null, headers: null };
    }
    return {
      status: response.finalStatus,
      content: response.body?.toString("utf8") ?? null,
      headers: Object.fromEntries(response.headers),
    };
  };
}

export type LighthouseDeps = {
  connect?: typeof puppeteer.connect;
  gather?: typeof navigationGather;
  audit?: typeof Runner.audit;
  resolve?: Resolve;
  fetchUrl?: SafeFetch;
};

async function closeBrowser(browser: Browser): Promise<void> {
  // Closed while requests are still being paused: disconnecting first would let
  // the browser send the ones that are waiting.
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    browser.close().catch(() => {}),
    new Promise<void>((done) => {
      timer = setTimeout(done, CLOSE_TIMEOUT_MS);
    }),
  ]);
  clearTimeout(timer);
  await browser.disconnect().catch(() => {});
}

/** puppeteer rejects a failed connect with the socket's event, not an `Error`. */
function connectFailure(cause: unknown): Error {
  const { message } = cause as { message?: unknown };
  return new Error(`Browserless connection failed: ${String(message)}`, {
    cause,
  });
}

/**
 * The Lighthouse result of `job.url`. One call per process at a time: Lighthouse
 * keeps state in globals, and the replaced fetcher is one of them.
 */
export async function runGuardedLighthouse(
  job: LighthouseJob,
  signal: AbortSignal,
  {
    connect = (options) => puppeteer.connect(options),
    gather = navigationGather,
    audit = (artifacts, options) => Runner.audit(artifacts, options),
    resolve = resolveAll,
    fetchUrl = safeFetch,
  }: LighthouseDeps = {},
): Promise<unknown> {
  signal.throwIfAborted();
  Fetcher.prototype.fetchResource = createResourceFetch(fetchUrl);

  const browser = await connect({
    browserWSEndpoint: job.endpoint,
    headers: job.headers,
    // Lighthouse emulates the device itself.
    defaultViewport: null,
  }).catch((error: unknown) => {
    throw connectFailure(error);
  });
  const over = new AbortController();
  const guard = createRequestGuard(resolve, over.signal);

  let stop: (reason: unknown) => void;
  const stopped = new Promise<never>((_, reject) => (stop = reject));
  stopped.catch(() => {});
  const onAbort = () => stop(signal.reason);
  signal.addEventListener("abort", onAbort, { once: true });
  browser.once("disconnected", () =>
    stop(new Error("Browserless connection closed")),
  );

  const work = async () => {
    signal.throwIfAborted();
    // On the browser itself, before any page exists: that covers frames,
    // popups and workers as well as the page.
    const session = await browser.target().createCDPSession();
    let mainFrame = "";
    session.on("Fetch.requestPaused", (paused) => {
      const { requestId, request, resourceType, frameId } = paused;
      const answer = async () => {
        if (await guard(request.url).catch(() => false)) {
          await session.send("Fetch.continueRequest", { requestId });
          return;
        }
        await session.send("Fetch.failRequest", {
          requestId,
          errorReason: "BlockedByClient",
        });
        // Without its document there is nothing to measure.
        if (resourceType === "Document" && frameId === mainFrame) {
          stop(new Error("The page led to a URL the server may not request"));
        }
      };
      // A failed answer means the request or its browser is already gone. An
      // unanswered request stays paused, so nothing is sent unchecked.
      answer().catch(() => {});
    });
    await session.send("Fetch.enable", {
      patterns: [{ urlPattern: "*", requestStage: "Request" }],
    });

    const page = await browser.newPage();
    const pageSession = await page.createCDPSession();
    const { frameTree } = await pageSession.send("Page.getFrameTree");
    mainFrame = frameTree.frame.id;

    return gather(page, job.url, {
      config: job.config,
      flags: { logLevel: "silent" },
    });
  };

  let gathered: Awaited<ReturnType<typeof work>>;
  try {
    gathered = await Promise.race([work(), stopped]);
  } finally {
    signal.removeEventListener("abort", onAbort);
    // Lookups still queued are not worth a thread any more.
    over.abort();
    await closeBrowser(browser);
  }

  // Scoring keeps this process busy, so paused requests would pile up
  // unanswered, and a process that dies releases them. The page is gone first.
  signal.throwIfAborted();
  const result = await audit(gathered.artifacts, gathered.runnerOptions);
  if (!result) throw new Error("Lighthouse returned no result");
  return result.lhr;
}
