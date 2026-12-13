/**
 * The crawl of one run. One loop in one job: take the next URL, fetch it,
 * store it with what it links to, and so on until a limit or the end.
 * Everything the loop knows about the site is in Postgres, so a restarted
 * worker goes on where the last one stopped.
 */

import { createHash, randomUUID } from "node:crypto";

import {
  isHtmlContentType,
  safeFetch,
  type SafeFetch,
  type SafeFetchResult,
} from "#server/infra/outbound/safe-fetch";
import * as frontierRepo from "#server/repositories/audit-frontier.repo";
import type {
  AuditFrontierRow,
  NewAuditFrontierRow,
} from "#server/repositories/audit-frontier.repo";
import * as pageTargetRepo from "#server/repositories/page-target.repo";
import * as pageRepo from "#server/repositories/audit-page.repo";
import * as runRepo from "#server/repositories/audit-run.repo";
import type { AuditRunRow } from "#server/repositories/audit-run.repo";
import {
  extractPageSignals,
  type PageSignals,
} from "#server/services/crawl/extract-page-signals";
import {
  auditSignalColumns,
  mergeRenderedSignals,
} from "#server/services/crawl/page-signal-columns";
import { ServiceError } from "#server/services/errors";
import { publishProjectEvent } from "#server/services/events/project-events";
import { componentLogger } from "#server/infra/logger";

import { classifyBlocked, type BlockKind } from "./blocking";
import {
  loadCrawlProperty,
  propertyCovers,
  type CrawlProperty,
} from "./coverage";
import { publishProgress, type PublishAuditEvent } from "./events";
import { endRun, isFailedResult, type AuditOutcome } from "./finish";
import { createAuditHttp, redirectTarget, type AuditHttp } from "./http";
import {
  AUDIT_USER_AGENT,
  BLOCKED_IN_A_ROW_LIMIT,
  HEARTBEAT_MS,
  MAX_DROPPED_COUNTED,
  MAX_RESUMES,
  MAX_START_REDIRECTS,
  MAX_WAITED_MS,
  maxRenderedPages,
  REFUSED_IN_A_ROW_LIMIT,
  RUN_TIME_LIMIT_MS,
  urlCap,
} from "./limits";
import { sleep, waitForSlot, type Sleep, type WaitForSlot } from "./politeness";
import { loadRobots, robotsAllow, type Robots } from "./robots";
import { readSitemapUrls } from "./sitemaps";
import { isExcluded, isPageUrl, normalizeAuditUrl, wwwVariants } from "./urls";

import type {
  AuditCrawlResult,
  AuditHostRefusal,
  AuditPageSource,
} from "~~/shared/types/audit";

const log = componentLogger("auditCrawler");

/** A rendered document is read up to the same size as a fetched one. */
const MAX_RENDERED_LENGTH = 1_048_576;
const POLL_MS = 1_000;
const PROGRESS_MS = 1_000;
const PRIORITY = { start: 0, sitemap: 1, link: 2 } as const;

export type RenderPage = (
  url: string,
  options: {
    signal: AbortSignal;
    userAgent: string;
    /** Whether the page itself may be taken to a URL. */
    mayNavigate: (url: string) => Promise<boolean>;
  },
) => Promise<{ html: string; url?: string }>;

export type CrawlDeps = {
  fetch: SafeFetch;
  /** Without one, pages are not rendered. */
  render?: RenderPage;
  waitForSlot: WaitForSlot;
  sleep: Sleep;
  loadProperty: (projectId: number) => Promise<CrawlProperty | null>;
  publish: PublishAuditEvent;
  now: () => number;
};

const DEFAULT_DEPS: CrawlDeps = {
  fetch: safeFetch,
  waitForSlot,
  sleep,
  loadProperty: loadCrawlProperty,
  publish: publishProjectEvent,
  now: Date.now,
};

/** Why the loop stops from outside. */
const CANCELLED = Symbol("cancelled");
/** The run was deleted or another delivery took it over. */
const LOST = Symbol("lost");

/** Reads the run once a second, and before every request. */
function watchRun(runId: number, token: string, now: () => number) {
  const controller = new AbortController();
  let beatAt = now();

  const check = async () => {
    const run = await runRepo.findById(runId);
    if (!run || run.workerToken !== token || run.status !== "running") {
      controller.abort(LOST);
    } else if (run.cancelRequestedAt) {
      controller.abort(CANCELLED);
    }
    controller.signal.throwIfAborted();
  };

  const timer = setInterval(() => {
    check()
      .then(async () => {
        if (now() - beatAt < HEARTBEAT_MS) return;
        beatAt = now();
        await runRepo.updateOwned(runId, token, {
          heartbeatAt: new Date(beatAt),
        });
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          log.warn({ err: error, runId }, "could not check on the audit run");
        }
      });
  }, POLL_MS);

  return {
    signal: controller.signal,
    check,
    stop: () => clearInterval(timer),
  };
}

type Page = {
  url: string;
  source: AuditPageSource;
  depth: number;
  inSitemap: boolean;
  frontierId: number;
};

function pageOf(row: AuditFrontierRow): Page {
  return {
    url: row.url,
    source: row.source,
    depth: row.depth,
    inSitemap: row.inSitemap,
    frontierId: row.id,
  };
}

function refused(reason: AuditHostRefusal): AuditOutcome {
  return { status: "failed", stopReason: "error", blockReason: reason };
}

function failed(errorMessage: string): AuditOutcome {
  return { status: "failed", stopReason: "error", errorMessage };
}

function blocked(
  reason: BlockKind | "robots_disallowed" | "robots_unreachable",
): AuditOutcome {
  return { status: "blocked", stopReason: "blocked", blockReason: reason };
}

/** Ends the run from within a request; carries how it ends. */
class LimitReached extends Error {
  constructor(readonly outcome: AuditOutcome) {
    super(outcome.stopReason);
  }
}

function createCrawl(
  run: AuditRunRow,
  token: string,
  deps: CrawlDeps,
  watch: ReturnType<typeof watchRun>,
) {
  const { options } = run;
  const { signal } = watch;
  const cap = urlCap(options.maxPages);

  let property: CrawlProperty;
  /** Main keyword by page URL, to count how often a page repeats its own. */
  let keywords = new Map<string, string>();
  let scope = new Set<string>();
  const robotsByOrigin = new Map<string, Robots>();
  const dropped = new Set<string>();

  let urlsDropped = run.urlsDropped;
  let renderedPages = run.renderedPages;
  let waitedMs = run.waitedMs;
  let renderSkipped = false;
  let pagesCrawled = 0;
  let pagesFailed = 0;
  let frontierSize = 0;
  let blockedInRow = 0;
  let refusedInRow = 0;
  let publishedAt = 0;

  const save = async (values: Parameters<typeof runRepo.updateOwned>[2]) => {
    if (!(await runRepo.updateOwned(run.id, token, values))) {
      // Asks why, and stops the loop with the right reason.
      await watch.check();
    }
  };

  const http: AuditHttp = createAuditHttp({
    fetch: deps.fetch,
    waitForSlot: deps.waitForSlot,
    sleep: deps.sleep,
    now: deps.now,
    signal,
    // Every request passes here, the start page's and the sitemaps' too.
    beforeRequest: async () => {
      await watch.check();
      const limit = limitReached();
      if (limit) throw new LimitReached(limit);
    },
    onWait: async (ms) => {
      waitedMs += ms;
      await save({ waitedMs });
    },
  });

  /** Why no further request may be made, if one of the limits says so. */
  function limitReached(): AuditOutcome | null {
    if (deps.now() - run.startedAt!.getTime() >= RUN_TIME_LIMIT_MS) {
      return { status: "completed", stopReason: "time_limit" };
    }
    return waitedMs >= MAX_WAITED_MS
      ? { status: "completed", stopReason: "rate_limited" }
      : null;
  }

  const covered = (url: string) =>
    propertyCovers(property.propertyUrl, new URL(url).hostname);
  const inScope = (url: string) => scope.has(new URL(url).hostname);

  async function robotsFor(url: string): Promise<Robots> {
    const { origin } = new URL(url);
    let robots = robotsByOrigin.get(origin);
    if (!robots) {
      robots = await loadRobots(http, origin, covered);
      robotsByOrigin.set(origin, robots);
    }
    return robots;
  }

  /** Whether a URL is one this run could have queued and fetched. */
  async function mayVisit(value: string): Promise<boolean> {
    const url = normalizeAuditUrl(value);
    return (
      !!url &&
      inScope(url) &&
      !isExcluded(url, options.excludePaths) &&
      robotsAllow(await robotsFor(url), url)
    );
  }

  function discover(
    url: string,
    source: AuditPageSource,
    depth: number,
  ): NewAuditFrontierRow {
    return {
      runId: run.id,
      url,
      source,
      depth,
      priority: source === "sitemap" ? PRIORITY.sitemap : PRIORITY.link,
      inSitemap: source === "sitemap",
      state: isExcluded(url, options.excludePaths) ? "excluded" : "pending",
    };
  }

  function countOverflow(urls: string[]) {
    for (const url of urls) {
      if (dropped.size >= MAX_DROPPED_COUNTED) return;
      // A digest, so that long URLs cost no more memory than short ones.
      const key = createHash("sha1").update(url).digest("base64").slice(0, 16);
      if (dropped.has(key)) continue;
      dropped.add(key);
      urlsDropped += 1;
    }
  }

  function read(
    page: Page,
    body: Buffer | string,
    result: SafeFetchResult,
    truncated: boolean,
  ): PageSignals | null {
    const signals = extractPageSignals({
      body,
      headers: result.headers,
      robotsTags: result.robotsTags,
      finalUrl: page.url,
      truncated,
      siteHosts: scope,
      keyword: keywords.get(page.url),
    });
    return signals.parseFailed ? null : signals;
  }

  async function renderSignals(
    page: Page,
    result: SafeFetchResult,
    fetched: PageSignals | null,
  ): Promise<PageSignals | null> {
    if (!options.renderJavascript || !deps.render) return null;
    if (renderedPages >= maxRenderedPages()) {
      renderSkipped = true;
      return null;
    }
    await deps.waitForSlot(new URL(page.url).hostname, signal);
    await watch.check();
    // Failed attempts count too: they cost the same browser time.
    renderedPages += 1;
    try {
      const { html, url } = await deps.render(page.url, {
        signal,
        userAgent: AUDIT_USER_AGENT,
        mayNavigate: mayVisit,
      });
      // A script may have led the browser elsewhere than the page it was sent
      // to; what it shows there is not this page.
      if (!html || (url !== undefined && !(await mayVisit(url)))) return null;
      const rendered = read(
        page,
        html.slice(0, MAX_RENDERED_LENGTH),
        result,
        html.length > MAX_RENDERED_LENGTH,
      );
      if (!rendered) return null;
      return fetched ? mergeRenderedSignals(fetched, rendered) : rendered;
    } catch (error) {
      signal.throwIfAborted();
      // Do not log the URL, it can carry tokens.
      log.warn({ err: error, runId: run.id }, "rendering failed");
      return null;
    }
  }

  /** Internal links, once per target. */
  function linksOf(signals: PageSignals) {
    const links = new Map<string, { anchor: string; rel: string }>();
    for (const link of signals.links) {
      if (!link.internal) continue;
      const target = normalizeAuditUrl(link.target);
      if (!target || !inScope(target) || links.has(target)) continue;
      links.set(target, { anchor: link.anchor, rel: link.rel.join(" ") });
    }
    return links;
  }

  /** Stores one answered URL and says whether the run has to end. */
  async function handle(
    page: Page,
    result: SafeFetchResult,
  ): Promise<AuditOutcome | null> {
    const status = result.finalStatus;
    const location = redirectTarget(result, page.url);
    const redirectTo = location
      ? (normalizeAuditUrl(location) ?? location.slice(0, 2_000))
      : null;

    let crawlResult: AuditCrawlResult;
    let blockKind: BlockKind | null = null;
    let signals: PageSignals | null = null;
    let rendered = false;

    if (result.error || status === null) {
      crawlResult = "error_network";
    } else if (
      (blockKind = classifyBlocked({
        status,
        headers: result.headers,
        body: result.body,
      }))
    ) {
      crawlResult = "blocked";
    } else if (status === 429) {
      crawlResult = "rate_limited";
    } else if (redirectTo) {
      crawlResult = "redirected";
    } else if (status < 200 || status > 299) {
      crawlResult = "error_http";
    } else if (!isHtmlContentType(result.contentType) || !result.body) {
      crawlResult = "non_html";
    } else {
      crawlResult = "fetched";
      signals = read(page, result.body, result, result.truncated);
      const fromBrowser = await renderSignals(page, result, signals);
      if (fromBrowser) {
        signals = fromBrowser;
        rendered = true;
      }
    }

    const links = signals ? linksOf(signals) : new Map<string, never>();
    const discovered = [...links.keys()]
      .filter(isPageUrl)
      .map((url) => discover(url, "link", page.depth + 1));
    if (redirectTo && URL.canParse(redirectTo)) {
      const target = normalizeAuditUrl(redirectTo);
      if (target && inScope(target) && isPageUrl(target)) {
        discovered.push(discover(target, "redirect", page.depth));
      }
    }

    const { inserted, added, overflow } = await pageRepo.record({
      page: {
        runId: run.id,
        url: page.url,
        source: page.source,
        crawlResult,
        statusCode: status,
        redirectTo,
        errorCode: result.error?.code ?? null,
        responseTimeMs: result.responseTimeMs,
        contentType: result.contentType,
        contentBytes: result.body === null ? null : result.bytesRead,
        ...(signals && auditSignalColumns(signals)),
        blockReason: blockKind,
        rendered,
        inSitemap: page.inSitemap,
        fetchedAt: new Date(deps.now()),
      },
      links: [...links].map(([toUrl, link]) => ({ toUrl, ...link })),
      discovered,
      room: cap - frontierSize,
      frontierId: page.frontierId,
    });
    frontierSize += added;
    countOverflow(overflow);
    // A setup that is run again meets the start page it already stored.
    if (inserted) {
      pagesCrawled += 1;
      if (isFailedResult(crawlResult)) pagesFailed += 1;
    }
    await save({ pagesCrawled, pagesFailed, urlsDropped, renderedPages });

    blockedInRow = crawlResult === "blocked" ? blockedInRow + 1 : 0;
    refusedInRow = crawlResult === "rate_limited" ? refusedInRow + 1 : 0;

    await progress();

    const isStart = page.source === "start";
    if (blockKind && (isStart || blockedInRow >= BLOCKED_IN_A_ROW_LIMIT)) {
      return blocked(blockKind);
    }
    if (
      crawlResult === "rate_limited" &&
      (isStart || refusedInRow >= REFUSED_IN_A_ROW_LIMIT)
    ) {
      return { status: "completed", stopReason: "rate_limited" };
    }
    return null;
  }

  async function progress() {
    if (deps.now() - publishedAt < PROGRESS_MS) return;
    publishedAt = deps.now();
    const frontier = await frontierRepo.countByState(run.id);
    // For whoever opens the run while it is still going.
    await save({
      urlsSkippedRobots: frontier.robots,
      urlsSkippedExcluded: frontier.excluded,
      frontierRemaining: frontier.pending,
    });
    await publishProgress(deps.publish, run, {
      crawled: pagesCrawled,
      queued: frontier.pending,
    });
  }

  /** Reads back what an earlier delivery of this job left. */
  async function restore() {
    await frontierRepo.resetInFlight(run.id);
    const frontier = await frontierRepo.countByState(run.id);
    frontierSize = Object.values(frontier).reduce((sum, n) => sum + n, 0);
    const results = await pageRepo.countByResult(run.id);
    pagesCrawled = results.reduce((sum, row) => sum + row.total, 0);
    pagesFailed = results
      .filter((row) => isFailedResult(row.crawlResult))
      .reduce((sum, row) => sum + row.total, 0);
    const latest = await pageRepo.listLatest(run.id, REFUSED_IN_A_ROW_LIMIT);
    const inRow = (result: AuditCrawlResult) => {
      const other = latest.findIndex((page) => page.crawlResult !== result);
      return other === -1 ? latest.length : other;
    };
    blockedInRow = inRow("blocked");
    refusedInRow = inRow("rate_limited");
  }

  /**
   * Resolves the start URL hop by hop, reads the sitemaps and stores page 1.
   * Only then is the scope of the run fixed.
   */
  async function setUp(): Promise<AuditOutcome | null> {
    let url = run.startUrl;
    let result: SafeFetchResult;

    for (let followed = 0; ; followed += 1) {
      if (!covered(url)) return refused("host_not_covered");
      const robots = await robotsFor(url);
      if (robots === "unreachable") return blocked("robots_unreachable");
      if (!robotsAllow(robots, url)) return blocked("robots_disallowed");
      if (isExcluded(url, options.excludePaths)) {
        return failed("START_URL_EXCLUDED");
      }

      result = await http.get(url);
      const target = redirectTarget(result, url);
      if (target === null) break;
      if (followed >= MAX_START_REDIRECTS) return failed("TOO_MANY_REDIRECTS");
      const next = normalizeAuditUrl(target);
      if (!next) return failed("INVALID_REDIRECT");
      url = next;
    }
    if (result.error) return failed(result.error.code);

    scope = new Set(wwwVariants(new URL(url).hostname));
    for (const host of scope) {
      if (!propertyCovers(property.propertyUrl, host)) scope.delete(host);
    }

    const robots = await robotsFor(url);
    const sitemapUrls = new Set<string>();
    try {
      await readSitemapUrls({
        http,
        roots: [
          ...(robots === "unreachable" ? [] : robots.sitemaps),
          new URL("/sitemap.xml", url).href,
        ],
        mayFetch: async (file) =>
          inScope(file) && robotsAllow(await robotsFor(file), file),
        inScope,
        cap,
        found: sitemapUrls,
      });
    } catch (error) {
      // The start page is still stored; the loop then ends the run.
      if (!(error instanceof LimitReached)) throw error;
    }

    await frontierRepo.addUpTo(
      run.id,
      [
        {
          runId: run.id,
          url,
          source: "start",
          priority: PRIORITY.start,
          inSitemap: sitemapUrls.has(url),
          state: "in_flight",
        },
      ],
      cap,
    );
    const start = (await frontierRepo.findByUrl(run.id, url))!;

    frontierSize = Object.values(
      await frontierRepo.countByState(run.id),
    ).reduce((sum, n) => sum + n, 0);
    const { added, overflow } = await frontierRepo.addUpTo(
      run.id,
      [...sitemapUrls]
        .filter((found) => found !== url && isPageUrl(found))
        .map((found) => discover(found, "sitemap", 0)),
      cap - frontierSize,
    );
    frontierSize += added;
    countOverflow(overflow);

    const outcome = await handle(pageOf(start), result);
    await save({ scopeHosts: [...scope] });
    return outcome;
  }

  async function loop(): Promise<AuditOutcome> {
    for (;;) {
      signal.throwIfAborted();
      const limit = limitReached();
      if (limit) return limit;
      if (pagesCrawled >= options.maxPages) {
        const { pending } = await frontierRepo.countByState(run.id);
        if (pending > 0) {
          return { status: "completed", stopReason: "page_limit" };
        }
        break;
      }

      const row = await frontierRepo.claimNext(run.id);
      if (!row) break;
      const robots = await robotsFor(row.url);
      if (!robotsAllow(robots, row.url)) {
        await frontierRepo.setState(row.id, "robots");
      } else {
        const outcome = await handle(pageOf(row), await http.get(row.url));
        if (outcome) return outcome;
      }
      // Lets the worker's other jobs have the event loop.
      await new Promise(setImmediate);
    }

    return {
      status: "completed",
      stopReason: renderSkipped ? "render_limit" : "finished",
    };
  }

  return async function crawl(): Promise<AuditOutcome> {
    let found: CrawlProperty | null;
    try {
      found = await deps.loadProperty(run.projectId);
    } catch (error) {
      if (!(error instanceof ServiceError)) throw error;
      return failed("SEARCH_CONSOLE_UNAVAILABLE");
    }
    if (!found) return refused("no_property");
    property = found;
    if (!covered(run.startUrl)) return refused("host_not_covered");
    keywords = new Map(
      (await pageTargetRepo.listWithUrlByProjectId(run.projectId)).map(
        (target) => [target.url, target.keyword],
      ),
    );

    try {
      return await crawlSite();
    } catch (error) {
      if (error instanceof LimitReached) return error.outcome;
      throw error;
    }
  };

  async function crawlSite(): Promise<AuditOutcome> {
    if (run.scopeHosts.length === 0) {
      await restore();
      const outcome = await setUp();
      if (outcome) return outcome;
    } else {
      scope = new Set(
        run.scopeHosts.filter((host) =>
          propertyCovers(property.propertyUrl, host),
        ),
      );
      if (scope.size === 0) return refused("host_not_covered");
      await restore();
    }
    return loop();
  }
}

/**
 * Crawls a run to its end. `null` when there was nothing to do or the run was
 * taken away while crawling.
 */
export async function runAudit(
  runId: number,
  overrides: Partial<CrawlDeps> = {},
): Promise<AuditRunRow | null> {
  const deps = { ...DEFAULT_DEPS, ...overrides };
  const token = randomUUID();
  const run = await runRepo.claim(runId, token, new Date(deps.now()));
  if (!run) return null;

  const end = (outcome: AuditOutcome) =>
    endRun(run.id, outcome, {
      publish: deps.publish,
      now: deps.now,
      workerToken: token,
    });
  const cancelled: AuditOutcome = {
    status: "cancelled",
    stopReason: "cancelled",
  };

  if (run.cancelRequestedAt) return end(cancelled);
  if (run.resumeCount > MAX_RESUMES) {
    return end({ status: "failed", stopReason: "worker_restart" });
  }

  const watch = watchRun(run.id, token, deps.now);
  try {
    const outcome = await createCrawl(run, token, deps, watch)();
    return await end(outcome);
  } catch (error) {
    if (watch.signal.reason === CANCELLED) return await end(cancelled);
    if (watch.signal.reason === LOST) return null;
    // A run deleted under the loop's feet fails its writes.
    if (!(await runRepo.findById(run.id))) return null;
    // The message may name internals, so only the log gets it.
    await end(failed("INTERNAL_ERROR"));
    throw error;
  } finally {
    watch.stop();
  }
}
