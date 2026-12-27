import { componentLogger } from "#server/infra/logger";
import { isDataForSeoConfigured } from "#server/infra/provider/dataforseo-http";
import * as questionRepo from "#server/repositories/ai-visibility-question.repo";
import type { QuestionWithText } from "#server/repositories/ai-visibility-question.repo";
import * as resultRepo from "#server/repositories/ai-visibility-result.repo";
import type { AiVisibilityResultRow } from "#server/repositories/ai-visibility-result.repo";
import * as runRepo from "#server/repositories/ai-visibility-run.repo";
import type { AiVisibilityRunRow } from "#server/repositories/ai-visibility-run.repo";
import * as settingsRepo from "#server/repositories/ai-visibility-settings.repo";
import type { AiVisibilitySettingsRow } from "#server/repositories/ai-visibility-settings.repo";
import { asSystem } from "#server/services/context";
import { requireProjectAccess } from "#server/services/projects/access";
import { ProviderError } from "#server/services/provider/errors";
import { postQueuedTasks } from "#server/services/provider/queued-post";
import {
  isSpendLimitReachedError,
  type SpendScope,
} from "#server/services/spend/errors";
import { postDataForSeoTasks } from "#server/workers/lib/serp/dataforseo-tasks";
import { isoWeekStart } from "~~/shared/utils/ai-visibility";
import { roundLedgerUsd } from "~~/shared/utils/cost-estimate";

import type { AiEngine } from "./engines";
import { projectAiEngines } from "./engines/enabled";
import { enqueueAiVisibilityRun } from "./enqueue";
import {
  getAiVisibilityAccess,
  hasAiVisibility,
  ownersWithAiVisibility,
} from "./gate";

const log = componentLogger("aiVisibility");

const FEATURE = "ai_visibility" as const;

export type AiVisibilityRunOutcome =
  | { state: "disabled" | "already_run" }
  | { state: "skipped"; reason: string }
  | { state: "posted" };

/** Queues this week's job of every project that is due. */
export async function fanOutAiVisibilityRuns(
  now: Date = new Date(),
): Promise<{ due: number }> {
  if ((await getAiVisibilityAccess()) === "off") return { due: 0 };
  const runnable = await settingsRepo.listRunnable();
  const owners = await ownersWithAiVisibility(
    asSystem("ai-visibility-run"),
    runnable.map((project) => project.userId),
  );
  const due = runnable.filter((project) => owners.has(project.userId));
  for (const project of due) {
    await enqueueAiVisibilityRun(project, "weekly", now);
  }
  return { due: due.length };
}

/** Thrown by `prepare` when every row of the engine exists: nothing to send. */
class NothingToPost extends Error {}

type EngineRun = {
  projectCuid: string;
  run: AiVisibilityRunRow;
  settings: AiVisibilitySettingsRow;
  questions: QuestionWithText[];
  engine: AiEngine;
};

function resultRow(
  { run, engine }: Pick<EngineRun, "run" | "engine">,
  question: QuestionWithText,
) {
  return {
    runId: run.id,
    projectId: run.projectId,
    questionVersionId: question.versionId,
    engine: engine.key,
    tag: `ai-visibility:${run.cuid}:${question.versionId}:${engine.key}`,
  };
}

/** Posts one engine's questions in one `task_post`, rows first. */
async function postEngine(args: EngineRun): Promise<void> {
  const { projectCuid, settings, questions, engine } = args;
  const price = engine.listPriceUsd;
  let rows: AiVisibilityResultRow[] = [];
  const texts = new Map(questions.map((q) => [q.versionId, q.text]));
  try {
    await postQueuedTasks(
      {
        actor: asSystem("ai-visibility-run"),
        projectCuid,
        feature: FEATURE,
      },
      {
        estimate: {
          expectedUsd: roundLedgerUsd(questions.length * price),
          maxUsd: roundLedgerUsd(questions.length * price),
          units: questions.length,
          assumptions: [],
        },
        endpoint: engine.taskPostPath,
        fallbackTaskUsd: price,
        async prepare() {
          rows = await resultRepo.insertNew(
            questions.map((question) => resultRow(args, question)),
          );
          if (rows.length === 0) throw new NothingToPost();
        },
        async post() {
          const posted = await postDataForSeoTasks(
            engine.taskPostPath,
            rows.map((row) =>
              engine.buildTask({
                question: texts.get(row.questionVersionId)!,
                locationCode: settings.locationCode,
                languageCode: settings.languageCode,
                tag: row.tag,
              }),
            ),
          );
          return rows.map((_, index) => ({
            providerTaskId: posted[index]?.providerTaskId ?? null,
            costUsd: posted[index]?.costUsd ?? null,
            rejectedStatusCode: posted[index]?.rejectedStatusCode,
          }));
        },
        async record(result) {
          // Unconfirmed: no ids; the sweep recovers them by tag via tasks_ready.
          if (result.unconfirmed) return;
          const now = new Date();
          for (const [index, row] of rows.entries()) {
            const slot = result.slots[index];
            if (slot?.rejectedStatusCode !== undefined) {
              await resultRepo.failUnposted(
                [row.id],
                `provider_${slot.rejectedStatusCode}`,
                now,
              );
            } else if (slot?.providerTaskId) {
              await resultRepo.setTaskId(row.id, slot.providerTaskId);
            }
          }
        },
      },
    );
  } catch (error) {
    if (error instanceof NothingToPost) return;
    if (error instanceof ProviderError && !error.possiblyBilled) {
      // Nothing was billed and no answer will come.
      await resultRepo.failUnposted(
        rows.map((row) => row.id),
        error.code,
        new Date(),
      );
    }
    throw error;
  }
}

async function skip(
  run: AiVisibilityRunRow,
  reason: string,
): Promise<AiVisibilityRunOutcome> {
  await runRepo.markSkipped(run.id, reason);
  return { state: "skipped", reason };
}

/**
 * The weekly (or first) run of one project: asks every confirmed engine every
 * active question. The run row is claimed first, so a repeated job posts nothing.
 */
export async function runAiVisibility(
  projectCuid: string,
  trigger: "weekly" | "initial",
  now: Date = new Date(),
): Promise<AiVisibilityRunOutcome> {
  if ((await getAiVisibilityAccess()) === "off") return { state: "disabled" };
  const system = asSystem("ai-visibility-run");
  const project = await requireProjectAccess(
    system,
    projectCuid,
    "project.spend",
  );
  // Asked again here: the owner may have lost the role since the job queued.
  if (!(await hasAiVisibility(system, project.userId))) {
    return { state: "disabled" };
  }
  const run = await runRepo.claim({
    projectId: project.id,
    periodStart: isoWeekStart(now),
    trigger,
    createdAt: now,
  });
  if (!run) return { state: "already_run" };

  const settings = await settingsRepo.findByProject(project.id);
  if (!settings?.enabled || !settings.costConfirmedAt) {
    return skip(run, "not_enabled");
  }
  const questions = await questionRepo.listWithText(project.id, {
    state: "active",
  });
  if (questions.length === 0) return skip(run, "no_active_questions");
  if (!isDataForSeoConfigured()) return skip(run, "provider_not_configured");

  // Only what this project confirmed: never an AI search switched on since.
  const { active: engines } = await projectAiEngines(settings);
  if (engines.length === 0) return skip(run, "awaiting_confirmation");

  const refused: { engine: AiEngine; scope: SpendScope }[] = [];
  for (const engine of engines) {
    try {
      await postEngine({
        projectCuid,
        run,
        settings,
        questions,
        engine,
      });
    } catch (error) {
      if (isSpendLimitReachedError(error)) {
        refused.push({ engine, scope: error.scope });
      } else {
        // One engine's failure does not stop the others.
        log.error(
          { err: error, engine: engine.key, projectId: project.id },
          "AI visibility tasks could not be posted",
        );
      }
    }
  }

  if (refused.length === engines.length) {
    return skip(run, `spend_limit:${refused[0]!.scope}`);
  }
  for (const { engine, scope } of refused) {
    await resultRepo.insertNew(
      questions.map((question) => ({
        ...resultRow({ run, engine }, question),
        state: "failed" as const,
        failureCode: `spend_limit:${scope}`,
        checkedAt: new Date(),
      })),
    );
  }
  await runRepo.markDoneIfComplete(run.id);
  return { state: "posted" };
}
