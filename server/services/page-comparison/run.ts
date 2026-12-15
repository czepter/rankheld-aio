import { componentLogger } from "#server/infra/logger";
import * as pageRepo from "#server/repositories/page-comparison-page.repo";
import * as comparisonRepo from "#server/repositories/page-comparison.repo";
import type { ComparisonPageRow } from "#server/repositories/page-comparison-page.repo";
import type { PageComparisonRow } from "#server/repositories/page-comparison.repo";
import { asSystem } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { findProjectByIdAsSystem } from "#server/services/projects/ownership";
import type { CwvMeasurement } from "#server/workers/lib/cwv-measure";
import type {
  ComparisonBlockedReason,
  ComparisonFailedReason,
  ComparisonLighthouse,
  PageComparisonSignals,
} from "~~/shared/types/page-comparison";
import type { LighthouseDevice } from "~~/shared/types/lighthouse";
import {
  computeScore,
  SCORE_VERSION,
} from "~~/shared/utils/page-comparison-score";

import { classifyFetch } from "./analysis/fetch-outcome";
import {
  COMPARISON_EXTRACTION_VERSION,
  extractComparisonSignals,
  preferRendered,
  shouldRender,
} from "./analysis/extract";
import {
  lighthouseOf,
  medianRuns,
  valuesOfRun,
} from "./analysis/lighthouse-values";
import { LIGHTHOUSE_RUNS, RUN_DEADLINE_MS } from "./limits";

const log = componentLogger("pageComparison");

export type FetchedPage = {
  status: number | null;
  finalStatus: number | null;
  finalUrl: string;
  headers: Headers;
  body: Buffer;
  truncated: boolean;
  redirectCount: number;
  robotsTags: string[];
  responseTimeMs: number | null;
  error: { code: string } | null;
};

export type RunDeps = {
  fetchPage: (url: string, signal: AbortSignal) => Promise<FetchedPage>;
  renderPage:
    | ((url: string, signal: AbortSignal) => Promise<{ html: string } | null>)
    | null;
  measure:
    | ((
        url: string,
        device: LighthouseDevice,
        signal: AbortSignal,
      ) => Promise<CwvMeasurement>)
    | null;
  now: () => Date;
};

const MAX_RENDERED_CHARS = 1_048_576;
const CHALLENGE_HEAD_BYTES = 64 * 1024;
const OWN_DYNAMIC_MIN_WORDS = 300;

const isHtml = (contentType: string | null) =>
  /^(text\/html|application\/xhtml\+xml)\b/i.test(contentType?.trim() ?? "");

type ReadPage = {
  row: ComparisonPageRow;
  url: string;
  signals: PageComparisonSignals;
};

type Verdict =
  | { kind: "ok" }
  | { kind: "blocked"; reason: ComparisonBlockedReason }
  | { kind: "failed"; reason: ComparisonFailedReason };

type Context = {
  comparison: PageComparisonRow;
  deps: RunDeps;
  deadline: AbortSignal;
  ownRenderedByDefault: boolean;
};

function failedPage(
  page: ComparisonPageRow,
  reason: ComparisonFailedReason,
  at: Date,
) {
  return pageRepo.saveResult(page.id, {
    status: "failed",
    statusReason: reason,
    score: null,
    scoreVersion: SCORE_VERSION,
    finishedAt: at,
  });
}

/** One fetch of a page and the reading of what came back, with the browser fallback for pages built on the client. */
async function readOne(
  ctx: Context,
  page: ComparisonPageRow,
): Promise<ReadPage | null> {
  const { comparison, deps, deadline } = ctx;
  await pageRepo.setStatus(page.id, {
    status: "fetching",
    startedAt: deps.now(),
  });

  // The per-fetch limit (FETCH_TIMEOUT_MS) belongs to the fetcher, which names
  // it TIMEOUT; only the run deadline travels as the caller's signal.
  const fetched = await deps.fetchPage(page.url, deadline);
  const contentType = fetched.headers.get("content-type");
  const readable =
    fetched.error === null && fetched.body.length > 0 && isHtml(contentType);
  const paaQuestions = comparison.serpContext?.paaQuestions ?? [];

  const extract = (body: Buffer | string, rendered: boolean) =>
    extractComparisonSignals({
      body,
      headers: fetched.headers,
      robotsTags: fetched.robotsTags,
      finalUrl: fetched.finalUrl,
      truncated: fetched.truncated,
      keyword: comparison.keyword,
      paaQuestions,
      now: deps.now(),
      transport: {
        httpStatus: fetched.finalStatus,
        redirectCount: fetched.redirectCount,
        contentType,
        contentBytes: fetched.body.length,
        responseTimeMs: fetched.responseTimeMs,
      },
      rendered,
    });

  const rawHtmlHead = fetched.body
    .subarray(0, CHALLENGE_HEAD_BYTES)
    .toString("utf8");
  const classify = (read: ReturnType<typeof extract> | null): Verdict =>
    classifyFetch({
      firstStatus: fetched.status,
      finalStatus: fetched.finalStatus,
      error: fetched.error,
      contentType,
      hasBody: fetched.body.length > 0,
      signals: read && !read.base.parseFailed ? read.base : null,
      titleAndText: {
        title: read?.base.title ?? null,
        text: read?.mainText ?? "",
      },
      rawHtmlHead,
    });

  let read = readable ? extract(fetched.body, false) : null;
  let verdict = classify(read);
  let rendered = false;

  const wantsRender =
    read !== null &&
    deps.renderPage !== null &&
    (verdict.kind === "ok" ||
      (verdict.kind === "failed" && verdict.reason === "empty_page")) &&
    (shouldRender(read.base) ||
      (page.slot === 0 &&
        ctx.ownRenderedByDefault &&
        read.base.mainWordCount < OWN_DYNAMIC_MIN_WORDS));
  if (wantsRender && read && deps.renderPage) {
    try {
      const renderedPage = await deps.renderPage(fetched.finalUrl, deadline);
      if (renderedPage?.html) {
        const candidate = extract(
          renderedPage.html.slice(0, MAX_RENDERED_CHARS),
          true,
        );
        if (
          !candidate.base.parseFailed &&
          preferRendered(read.base, candidate.base)
        ) {
          read = candidate;
          verdict = classify(candidate);
          rendered = true;
        }
      }
    } catch (error) {
      log.warn(
        { err: error, url: page.url },
        "rendering failed, static reading kept",
      );
    }
  }

  const at = deps.now();
  if (verdict.kind !== "ok" || !read?.signals) {
    const final: Verdict =
      verdict.kind === "ok"
        ? { kind: "failed", reason: "empty_page" }
        : verdict;
    await pageRepo.saveFetched(page.id, {
      finalUrl: fetched.finalUrl,
      httpStatus: fetched.finalStatus,
      rendered: false,
      signals: null,
      fetchedAt: at,
      status: final.kind === "blocked" ? "blocked" : "failed",
      statusReason: final.reason,
      extractionVersion: COMPARISON_EXTRACTION_VERSION,
    });
    await pageRepo.saveResult(page.id, {
      status: final.kind === "blocked" ? "blocked" : "failed",
      statusReason: final.reason,
      score: null,
      scoreVersion: SCORE_VERSION,
      finishedAt: at,
    });
    return null;
  }

  await pageRepo.saveFetched(page.id, {
    finalUrl: fetched.finalUrl,
    httpStatus: fetched.finalStatus,
    rendered,
    signals: read.signals,
    fetchedAt: at,
    status: "fetching",
    statusReason: null,
    extractionVersion: COMPARISON_EXTRACTION_VERSION,
  });
  return { row: page, url: fetched.finalUrl, signals: read.signals };
}

async function measureOne(ctx: Context, page: ReadPage): Promise<void> {
  const { comparison, deps, deadline } = ctx;
  const device = comparison.device as LighthouseDevice;
  await pageRepo.setStatus(page.row.id, { status: "lighthouse" });

  const runs: ReturnType<typeof valuesOfRun>[] = [];
  let version: string | null = null;
  let error: ComparisonLighthouse["error"] = null;

  if (!deps.measure) {
    error = "browserless_not_configured";
  } else {
    let failures = 0;
    let lastMessage = "";
    for (let attempt = 0; attempt < LIGHTHOUSE_RUNS; attempt += 1) {
      if (deadline.aborted) break;
      try {
        const measurement = await deps.measure(page.url, device, deadline);
        runs.push(
          valuesOfRun(measurement.result, {
            metrics: measurement.metrics,
            scores: measurement.scores,
            durationMs: measurement.durationMs,
          }),
        );
        version = measurement.lighthouseVersion ?? version;
        failures = 0;
      } catch (cause) {
        lastMessage = cause instanceof Error ? cause.message : String(cause);
        failures += 1;
        log.warn({ err: cause, url: page.url }, "Lighthouse run failed");
      }
      await pageRepo.setLighthouseRunsDone(page.row.id, attempt + 1);
      if (failures >= 2) break;
    }
    if (runs.length === 0) {
      if (deadline.aborted) error = "deadline";
      else if (/timeout/i.test(lastMessage)) error = "timeout";
      else error = "lighthouse_failed";
    } else if (medianRuns(runs) === null) {
      error = "no_metrics";
    }
  }

  const at = deps.now();
  const lighthouse = lighthouseOf(
    device,
    runs,
    error,
    version,
    at,
    LIGHTHOUSE_RUNS,
  );
  await pageRepo.saveLighthouse(page.row.id, lighthouse);
  await pageRepo.saveResult(page.row.id, {
    status: "done",
    statusReason: null,
    score: computeScore({ signals: page.signals, lighthouse }),
    scoreVersion: SCORE_VERSION,
    finishedAt: at,
  });
}

export function comparisonStatusOf(
  pages: readonly { status: string }[],
): "done" | "partial" | "failed" {
  const done = pages.filter((page) => page.status === "done").length;
  if (done === 0) return "failed";
  return done === pages.length ? "done" : "partial";
}

async function internalFailure(
  page: ComparisonPageRow,
  error: unknown,
  at: Date,
): Promise<void> {
  log.error({ err: error, pageId: page.id }, "comparison page failed");
  await failedPage(page, "internal", at);
}

async function execute(
  comparison: PageComparisonRow,
  deps: RunDeps,
): Promise<string> {
  if (!comparison.startedAt) {
    await comparisonRepo.markStarted(comparison.id, deps.now());
  }
  await pageRepo.resetUnfinished(comparison.id);

  const project = await findProjectByIdAsSystem(
    asSystem("page-comparison"),
    comparison.projectId,
  );
  const ctx: Context = {
    comparison,
    deps,
    deadline: AbortSignal.timeout(RUN_DEADLINE_MS),
    ownRenderedByDefault: project?.renderingMode === "dynamic",
  };

  const pages = await pageRepo.listByComparison(comparison.id);
  const read: ReadPage[] = [];
  for (const page of pages) {
    if (page.status !== "queued") continue;
    if (ctx.deadline.aborted) {
      await failedPage(page, "deadline", deps.now());
      continue;
    }
    try {
      const result = await readOne(ctx, page);
      if (result) read.push(result);
    } catch (error) {
      await internalFailure(page, error, deps.now());
    }
  }

  for (const page of read) {
    try {
      await measureOne(ctx, page);
    } catch (error) {
      await internalFailure(page.row, error, deps.now());
    }
  }

  const status = comparisonStatusOf(
    await pageRepo.listByComparison(comparison.id),
  );
  await comparisonRepo.finish(comparison.id, status, deps.now());
  return status;
}

/** Last attempt: whatever did not finish fails, so the keyword's running slot is free again. */
async function releaseAfterFailure(
  comparisonId: number,
  at: Date,
): Promise<void> {
  try {
    await pageRepo.failUnfinishedPages(comparisonId, "internal", at);
    const pages = await pageRepo.listByComparison(comparisonId);
    await comparisonRepo.finish(comparisonId, comparisonStatusOf(pages), at);
  } catch (error) {
    log.error({ err: error, comparisonId }, "releasing the comparison failed");
  }
}

export async function runPageComparison(
  comparisonId: number,
  deps: RunDeps,
  opts: { lastAttempt?: boolean } = {},
): Promise<{ status: string }> {
  const comparison = await comparisonRepo.findById(comparisonId);
  if (!comparison) throw new ServiceError(404, "Comparison not found");
  if (comparison.status !== "running") return { status: comparison.status };

  try {
    return { status: await execute(comparison, deps) };
  } catch (error) {
    if (opts.lastAttempt) await releaseAfterFailure(comparisonId, deps.now());
    throw error;
  }
}
