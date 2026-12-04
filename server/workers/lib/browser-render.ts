// Renders a page in a browser this process drives, so that every request the
// page makes can be judged before it is sent. What this does and does not cover
// is recorded in docs/architecture/decisions/ADR-011.

import {
  checkUrl,
  resolveAll,
  type Resolve,
} from "#server/infra/outbound/url-policy";

import {
  connectDevtools,
  type ConnectDevtools,
  type DevtoolsConnection,
} from "./devtools-connection";

/** A render must not count as a visit in the site's own analytics. */
const ANALYTICS_REQUESTS = [
  /\/api\/send(?:[?#].*)?$/,
  /\/api\/collect(?:[?#].*)?$/,
  /https?:\/\/([^/]+\.)?google-analytics\.com\/(?:analytics|gtag)\.js(?:[?#].*)?$/,
  /https?:\/\/([^/]+\.)?google-analytics\.com\/(?:g\/)?collect(?:[?#].*)?$/,
  /https?:\/\/stats\.g\.doubleclick\.net\/g\/collect(?:[?#].*)?$/,
  /https?:\/\/([^/]+\.)?googletagmanager\.com\/(?:gtag\/js|gtm\.js)(?:[?#].*)?$/,
  /https?:\/\/www\.googleadservices\.com\//,
  /https?:\/\/googleads\.g\.doubleclick\.net\//,
  /https?:\/\/plausible\.io\/api\/event(?:[?#].*)?$/,
  /https?:\/\/plausible\.io\/js\/script(?:\.[^/?#]+)?\.js(?:[?#].*)?$/,
  /\/matomo\.php(?:[?#].*)?$/,
  /\/matomo\.js(?:[?#].*)?$/,
  /https?:\/\/[^/]*(?:posthog\.com|posthog\.host)\/(?:capture|batch|i\/v0\/e)(?:[?#].*)?$/,
  /https?:\/\/api\.segment\.io\/v1\//,
  /https?:\/\/cdn\.segment\.com\//,
  /https?:\/\/api(?:-js)?\.mixpanel\.com\//,
  /https?:\/\/api(?:2|\.eu)?\.amplitude\.com\//,
  /https?:\/\/[^/]*\.clarity\.ms\//,
  /https?:\/\/[^/]*\.hotjar\.com\//,
  /https?:\/\/[^/]*\.fullstory\.com\//,
  /https?:\/\/[^/]*\.(?:use)?fathom\.com\//,
  /https?:\/\/[^/]*\.simpleanalytics(?:cdn)?\.com\//,
  /https?:\/\/[^/]*\.cloudflareinsights\.com\//,
  /https?:\/\/[^/]*\/cdn-cgi\/zaraz\//,
  /https?:\/\/[^/]*\.pirsch\.io\//,
];

/** These never leave the browser. */
const LOCAL_SCHEMES = /^(?:data|blob|about):/i;

export type RequestGuard = (url: string) => Promise<boolean>;

/** A page chooses how many hosts it asks for. */
const MAX_HOSTS_PER_RENDER = 200;

/**
 * A lookup holds a thread of libuv's pool, four by default, which the whole
 * worker shares. Renders together never take more than this many.
 */
const MAX_LOOKUPS_AT_ONCE = 2;

let lookupsRunning = 0;
const lookupsWaiting: (() => void)[] = [];

async function inLookupSlot<T>(task: () => Promise<T>): Promise<T> {
  while (lookupsRunning >= MAX_LOOKUPS_AT_ONCE) {
    await new Promise<void>((free) => lookupsWaiting.push(free));
  }
  lookupsRunning += 1;
  try {
    return await task();
  } finally {
    lookupsRunning -= 1;
    lookupsWaiting.shift()?.();
  }
}

/**
 * Says whether the browser may send a request. One guard serves one browser
 * call and looks each host up once in it. Anything that cannot be judged is
 * refused, as is every new host once `over` has aborted.
 */
export function createRequestGuard(
  resolve: Resolve = resolveAll,
  over?: AbortSignal,
): RequestGuard {
  const answers = new Map<string, Promise<string[]>>();
  const resolveOnce: Resolve = (hostname) => {
    let answer = answers.get(hostname);
    if (!answer) {
      if (answers.size >= MAX_HOSTS_PER_RENDER) {
        return Promise.reject(new Error("Too many hosts for one render"));
      }
      answer = inLookupSlot(async () => {
        over?.throwIfAborted();
        return resolve(hostname);
      });
      answers.set(hostname, answer);
    }
    return answer;
  };

  return async (url) => {
    if (LOCAL_SCHEMES.test(url)) return true;
    if (ANALYTICS_REQUESTS.some((pattern) => pattern.test(url))) return false;
    try {
      await checkUrl(url, resolveOnce);
      return true;
    } catch {
      return false;
    }
  };
}

export type RenderRequest = {
  /** WebSocket address of the browser. */
  endpoint: string;
  headers: Record<string, string>;
  url: string;
  signal: AbortSignal;
  /** Replaces the browser's own name. */
  userAgent?: string;
  /**
   * Judges every document the page itself loads, redirects included, on top of
   * the request guard. The result then names the URL the page ended on.
   */
  mayNavigate?: (url: string) => Promise<boolean>;
};

/** The same text a browser's "outer HTML of the whole document" gives. */
const SERIALIZE_DOCUMENT = `(document.doctype
  ? new XMLSerializer().serializeToString(document.doctype)
  : "") + (document.documentElement?.outerHTML ?? "")`;

const CLOSE_TIMEOUT_MS = 5_000;

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

async function answerPausedRequest(
  browser: DevtoolsConnection,
  guard: (url: string, params: Record<string, unknown>) => Promise<boolean>,
  params: Record<string, unknown>,
  sessionId: string | undefined,
): Promise<void> {
  const requestId = str(params.requestId);
  const url = str((params.request as { url?: unknown } | undefined)?.url);
  const allowed = await guard(url, params).catch(() => false);

  await browser.send(
    allowed ? "Fetch.continueRequest" : "Fetch.failRequest",
    allowed ? { requestId } : { requestId, errorReason: "BlockedByClient" },
    sessionId,
  );
}

async function closeBrowser(browser: DevtoolsConnection): Promise<void> {
  // Closed while requests are still being paused: detaching first would let
  // the browser send the ones that are waiting.
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    browser.send("Browser.close").catch(() => {}),
    new Promise<void>((done) => {
      timer = setTimeout(done, CLOSE_TIMEOUT_MS);
    }),
  ]);
  clearTimeout(timer);
  browser.close();
}

async function readRenderedDocument(
  browser: DevtoolsConnection,
  { url, userAgent: replacement, mayNavigate }: RenderRequest,
  onMainFrame: (frameId: string) => void,
): Promise<{ html: string; url?: string }> {
  const { targetId } = await browser.send("Target.createTarget", {
    url: "about:blank",
  });
  const attached = await browser.send("Target.attachToTarget", {
    targetId,
    flatten: true,
  });
  const pageSession = str(attached.sessionId);

  let markLoaded: () => void;
  const loaded = new Promise<void>((done) => (markLoaded = done));
  browser.on(({ method, sessionId }) => {
    if (method === "Page.loadEventFired" && sessionId === pageSession) {
      markLoaded();
    }
  });

  await browser.send("Page.enable", {}, pageSession);
  if (mayNavigate) {
    const tree = await browser.send("Page.getFrameTree", {}, pageSession);
    const { frame } = (tree.frameTree ?? {}) as { frame?: { id?: unknown } };
    onMainFrame(str(frame?.id));
  }
  const userAgent =
    replacement ??
    str((await browser.send("Browser.getVersion")).userAgent).replace(
      "HeadlessChrome",
      "Chrome",
    );
  await browser.send(
    "Emulation.setUserAgentOverride",
    { userAgent },
    pageSession,
  );

  const navigation = await browser.send("Page.navigate", { url }, pageSession);
  if (navigation.errorText) {
    throw new Error(
      `Browserless navigation failed: ${str(navigation.errorText)}`,
    );
  }
  await loaded;

  const evaluate = async (expression: string) => {
    const evaluated = await browser.send(
      "Runtime.evaluate",
      { expression, returnByValue: true },
      pageSession,
    );
    return str((evaluated.result as { value?: unknown } | undefined)?.value);
  };
  const html = await evaluate(SERIALIZE_DOCUMENT);
  // Read after the document, so that a navigation in between shows.
  return mayNavigate
    ? { html, url: await evaluate("location.href") }
    : { html };
}

export function createRenderer({
  connect = connectDevtools,
  resolve = resolveAll,
}: { connect?: ConnectDevtools; resolve?: Resolve } = {}) {
  return async function renderPage(
    request: RenderRequest,
  ): Promise<{ html: string; url?: string }> {
    const { endpoint, headers, signal, mayNavigate } = request;
    const browser = await connect(endpoint, headers, signal);
    const over = new AbortController();
    const requestGuard = createRequestGuard(resolve, over.signal);
    let mainFrame = "";
    const guard = async (url: string, params: Record<string, unknown>) => {
      const navigation =
        params.resourceType === "Document" && params.frameId === mainFrame;
      if (navigation && mayNavigate && !(await mayNavigate(url))) return false;
      return requestGuard(url);
    };

    const stopped = new Promise<never>((_, reject) => {
      if (signal.aborted) reject(signal.reason);
      signal.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      });
      void browser.closed.then(() =>
        reject(new Error("Browserless connection closed")),
      );
    });

    browser.on(({ method, params, sessionId }) => {
      if (method !== "Fetch.requestPaused") return;
      // A failed answer means the request or its browser is already gone. An
      // unanswered request stays paused, so nothing is sent unchecked.
      answerPausedRequest(browser, guard, params, sessionId).catch(() => {});
    });

    const render = async () => {
      // On the browser itself, before any page exists: that covers frames,
      // popups and workers as well as the page.
      await browser.send("Fetch.enable", {
        patterns: [{ urlPattern: "*", requestStage: "Request" }],
      });
      return readRenderedDocument(browser, request, (frameId) => {
        mainFrame = frameId;
      });
    };

    try {
      return await Promise.race([render(), stopped]);
    } finally {
      // Lookups still queued are not worth a thread any more.
      over.abort();
      await closeBrowser(browser);
    }
  };
}

export const renderPage = createRenderer();
