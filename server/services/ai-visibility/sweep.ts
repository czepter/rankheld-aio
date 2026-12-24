import { componentLogger } from "#server/infra/logger";
import { isDataForSeoConfigured } from "#server/infra/provider/dataforseo-http";
import * as resultRepo from "#server/repositories/ai-visibility-result.repo";
import type { AiVisibilityResultRow } from "#server/repositories/ai-visibility-result.repo";
import * as runRepo from "#server/repositories/ai-visibility-run.repo";
import * as settingsRepo from "#server/repositories/ai-visibility-settings.repo";
import { asSystem } from "#server/services/context";
import { findProjectByIdAsSystem } from "#server/services/projects/access";
import { isTransientDataForSeoStatus } from "#server/services/provider/errors";
import { adjustPostedSerpTaskCost } from "#server/services/provider/task-ledger";
import { projectDomain } from "#server/services/serp/constants";
import { getTaskStatus } from "#server/workers/lib/serp/dataforseo";
import { getDataForSeoTask } from "#server/workers/lib/serp/dataforseo-tasks";

import { isLinked, isMentioned } from "./detection";
import { findAiEngine } from "./engines";
import { getAiVisibilityAccess } from "./gate";
import { sanitizeAnswerText, sanitizeSources, sanitizeUrl } from "./sanitize";

const log = componentLogger("aiVisibility");

/** A task is asked for once it is this old. */
const PULL_AFTER_MS = 2 * 60_000;
/** A result still pending after this long is given up. */
const GIVE_UP_AFTER_MS = 24 * 60 * 60_000;
/** A run is only closed by the sweep once its job has surely ended. */
const CLOSE_RUN_AFTER_MS = 10 * 60_000;
const SWEEP_LIMIT = 500;

/** "Created", "handed to the queue", "in the queue": not an answer yet. */
const IN_FLIGHT_STATUS_CODES = new Set([20100, 40601, 40602]);
const SUCCESS_STATUS_CODE = 20000;
/** "No Search Results": the task ran and there is nothing to answer with. */
const NO_RESULTS_STATUS_CODE = 40102;

export type AiImportOutcome =
  "done" | "no_answer" | "failed" | "pending" | "skipped";

function taskCost(payload: unknown): number | null {
  const cost = (payload as { tasks?: { cost?: unknown }[] })?.tasks?.[0]?.cost;
  return typeof cost === "number" && Number.isFinite(cost) ? cost : null;
}

const failed = (failureCode: string, costUsd: number | null, now: Date) => ({
  state: "failed" as const,
  failureCode,
  costUsd,
  checkedAt: now,
});

/**
 * Fetches the answer of one pending result and stores it. Idempotent: only a
 * row that is still pending is written.
 */
export async function importAiVisibilityResult(
  row: AiVisibilityResultRow,
  now: Date = new Date(),
): Promise<AiImportOutcome> {
  const engine = findAiEngine(row.engine);
  if (!engine || !row.providerTaskId) return "skipped";
  const payload = await getDataForSeoTask(
    engine.taskGetPath(row.providerTaskId),
  );
  const { statusCode } = getTaskStatus(payload);
  if (
    statusCode === null ||
    IN_FLIGHT_STATUS_CODES.has(statusCode) ||
    isTransientDataForSeoStatus(statusCode)
  ) {
    return "pending";
  }
  const cost = taskCost(payload);
  const fail = async (code: string): Promise<AiImportOutcome> =>
    (await resultRepo.claim(row.id, failed(code, cost, now)))
      ? "failed"
      : "skipped";
  // Generic despite its name: carries a cost difference to any posted task.
  const book = () => adjustPostedSerpTaskCost(row.providerTaskId!, cost);
  const noAnswer = async (): Promise<AiImportOutcome> => {
    const values = { state: "no_answer" as const, costUsd: cost };
    if (!(await resultRepo.claim(row.id, { ...values, checkedAt: now }))) {
      return "skipped";
    }
    await book();
    return "no_answer";
  };
  if (statusCode === NO_RESULTS_STATUS_CODE) return noAnswer();
  if (statusCode !== SUCCESS_STATUS_CODE) return fail(`provider_${statusCode}`);

  const parsed = engine.parseResult(payload);
  if (parsed.kind === "malformed") return fail("unreadable_answer");
  if (parsed.kind === "no_answer") return noAnswer();

  const [project, settings] = await Promise.all([
    findProjectByIdAsSystem(asSystem("ai-visibility-sweep"), row.projectId),
    settingsRepo.findByProject(row.projectId),
  ]);
  if (!project || !settings) return "skipped";
  const domain = projectDomain(project.rootUrl);
  const answerText = sanitizeAnswerText(parsed.answerText);
  const sources = sanitizeSources(parsed.sources);
  const urls = [...parsed.sources.map((s) => s.url), ...parsed.links].flatMap(
    (url) => sanitizeUrl(url) ?? [],
  );
  const stored = await resultRepo.claim(row.id, {
    state: "done",
    mentioned: isMentioned(parsed.answerText, {
      brandName: settings.brandName,
      brandVariants: settings.brandVariants,
      domain,
    }),
    linked: isLinked(urls, domain),
    answerText,
    sources,
    costUsd: cost,
    checkedAt: now,
  });
  if (!stored) return "skipped";
  await book();
  return "done";
}

export type AiSweepSummary = {
  done: number;
  no_answer: number;
  failed: number;
  pending: number;
  timedOut: number;
  runsClosed: number;
};

/**
 * The retrieval: fetches what is due, gives up what is too old and closes the
 * runs with nothing left to wait for. `task_get` is free of charge.
 */
export async function sweepAiVisibility(
  now: Date = new Date(),
): Promise<AiSweepSummary> {
  const summary: AiSweepSummary = {
    done: 0,
    no_answer: 0,
    failed: 0,
    pending: 0,
    timedOut: 0,
    runsClosed: 0,
  };
  // Paid answers are fetched for every project, whoever the tier leaves in.
  if ((await getAiVisibilityAccess()) === "off") return summary;

  if (isDataForSeoConfigured()) {
    const due = await resultRepo.listAwaiting(
      new Date(now.getTime() - PULL_AFTER_MS),
      SWEEP_LIMIT,
    );
    for (const row of due) {
      try {
        const outcome = await importAiVisibilityResult(row, now);
        if (outcome !== "skipped") summary[outcome] += 1;
      } catch (error) {
        log.warn(
          { err: error, resultId: row.id },
          "could not fetch an AI visibility result",
        );
      }
    }
  }
  summary.timedOut = await resultRepo.failPendingPostedBefore(
    new Date(now.getTime() - GIVE_UP_AFTER_MS),
    "timeout",
    now,
  );
  summary.runsClosed = await runRepo.closeCompleted(
    new Date(now.getTime() - CLOSE_RUN_AFTER_MS),
  );
  return summary;
}
