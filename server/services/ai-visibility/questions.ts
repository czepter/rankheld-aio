import * as questionVersionRepo from "#server/repositories/ai-visibility-question-version.repo";
import * as questionRepo from "#server/repositories/ai-visibility-question.repo";
import type { QuestionWithText } from "#server/repositories/ai-visibility-question.repo";
import * as resultRepo from "#server/repositories/ai-visibility-result.repo";
import * as settingsRepo from "#server/repositories/ai-visibility-settings.repo";
import { inTransaction } from "#server/repositories/transaction.repo";
import type { Actor } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import type {
  AiVisibilityCostConsent,
  AiVisibilityQuestionBody,
  AiVisibilityQuestionDetailDto,
  AiVisibilityQuestionDto,
  AiVisibilityQuestionPatch,
} from "~~/shared/types/ai-visibility";
import {
  AI_VISIBILITY_MAX_ACTIVE_QUESTIONS,
  AI_VISIBILITY_MAX_QUESTION_LENGTH,
  AI_VISIBILITY_MIN_QUESTION_LENGTH,
} from "~~/shared/utils/ai-visibility";

import { requireCostConsent } from "./consent";
import { estimateFor } from "./estimate";
import { assertAiVisibilityEnabled } from "./gate";
import { toResultDto } from "./results";
import { sanitizeSources, sanitizeText } from "./sanitize";

function toDto(row: QuestionWithText): AiVisibilityQuestionDto {
  return {
    cuid: row.cuid,
    state: row.state,
    versionId: row.versionId,
    text: row.text,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function cleanText(value: string): string {
  const text = sanitizeText(value, AI_VISIBILITY_MAX_QUESTION_LENGTH + 1);
  if (
    text.length < AI_VISIBILITY_MIN_QUESTION_LENGTH ||
    text.length > AI_VISIBILITY_MAX_QUESTION_LENGTH
  ) {
    throw new ServiceError(
      400,
      `A question has ${AI_VISIBILITY_MIN_QUESTION_LENGTH} to ${AI_VISIBILITY_MAX_QUESTION_LENGTH} characters`,
      { code: "invalid_question" },
    );
  }
  return text;
}

/** Call under the project's question lock. */
async function assertRoomForActive(projectId: number): Promise<void> {
  if (
    (await questionRepo.countActive(projectId)) >=
    AI_VISIBILITY_MAX_ACTIVE_QUESTIONS
  ) {
    throw new ServiceError(
      409,
      `A project may have at most ${AI_VISIBILITY_MAX_ACTIVE_QUESTIONS} active questions`,
      {
        code: "too_many_questions",
        limit: AI_VISIBILITY_MAX_ACTIVE_QUESTIONS,
      },
    );
  }
}

/**
 * While the project is switched on, one more active question raises the weekly
 * cost: the consent is to what one question costs a month.
 */
async function requireQuestionConsent(
  actor: Actor,
  projectId: number,
  input: AiVisibilityCostConsent,
): Promise<void> {
  if (!(await settingsRepo.findByProject(projectId))?.enabled) return;
  await requireCostConsent(
    actor,
    input,
    estimateFor(1),
    "The monthly cost of the question must be confirmed",
  );
}

async function findOr404(
  projectId: number,
  questionCuid: string,
): Promise<QuestionWithText> {
  const [row] = await questionRepo.listWithText(projectId, {
    cuid: questionCuid,
  });
  if (!row) throw new ServiceError(404, "Question not found");
  return row;
}

export async function listAiVisibilityQuestions(
  actor: Actor,
  projectCuid: string,
): Promise<AiVisibilityQuestionDto[]> {
  await assertAiVisibilityEnabled();
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  return (await questionRepo.listWithText(project.id)).map(toDto);
}

export async function createAiVisibilityQuestion(
  actor: Actor,
  projectCuid: string,
  input: AiVisibilityQuestionBody,
): Promise<AiVisibilityQuestionDto> {
  await assertAiVisibilityEnabled();
  // An active question is asked, and paid, every week.
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.spend",
  );
  const text = cleanText(input.text);
  await requireQuestionConsent(actor, project.id, input);
  const cuid = await inTransaction(async () => {
    await questionRepo.lockProject(project.id);
    await assertRoomForActive(project.id);
    const question = await questionRepo.insert(project.id);
    await questionVersionRepo.insert({
      questionId: question.id,
      projectId: project.id,
      text,
    });
    return question.cuid;
  });
  return toDto(await findOr404(project.id, cuid));
}

/** A new text is a new version; old results stay with the old one. */
export async function updateAiVisibilityQuestion(
  actor: Actor,
  projectCuid: string,
  questionCuid: string,
  input: AiVisibilityQuestionPatch,
): Promise<AiVisibilityQuestionDto> {
  await assertAiVisibilityEnabled();
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    input.state === "active" ? "project.spend" : "project.write",
  );
  const text = input.text === undefined ? undefined : cleanText(input.text);
  await inTransaction(async () => {
    await questionRepo.lockProject(project.id);
    const current = await findOr404(project.id, questionCuid);
    if (input.state === "active" && current.state !== "active") {
      await assertRoomForActive(project.id);
      await requireQuestionConsent(actor, project.id, input);
    }
    const changed = text !== undefined && text !== current.text;
    if (changed) {
      await questionVersionRepo.insert({
        questionId: current.id,
        projectId: project.id,
        text,
      });
    }
    if (changed || (input.state && input.state !== current.state)) {
      await questionRepo.update(project.id, current.id, {
        state: input.state,
      });
    }
  });
  return toDto(await findOr404(project.id, questionCuid));
}

export async function deleteAiVisibilityQuestion(
  actor: Actor,
  projectCuid: string,
  questionCuid: string,
): Promise<{ deleted: true }> {
  await assertAiVisibilityEnabled();
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  if (!(await questionRepo.remove(project.id, questionCuid))) {
    throw new ServiceError(404, "Question not found");
  }
  return { deleted: true };
}

export async function getAiVisibilityQuestion(
  actor: Actor,
  projectCuid: string,
  questionCuid: string,
): Promise<AiVisibilityQuestionDetailDto> {
  await assertAiVisibilityEnabled();
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const question = await findOr404(project.id, questionCuid);
  const [versions, results] = await Promise.all([
    questionVersionRepo.listByQuestion(project.id, question.id),
    resultRepo.listByQuestion(project.id, question.id),
  ]);
  return {
    ...toDto(question),
    versions: versions.map((version) => ({
      id: version.id,
      text: version.text,
      createdAt: version.createdAt.toISOString(),
    })),
    results: results.map((row) => ({
      ...toResultDto(row),
      answerText: row.answerText,
      // Stored sanitized; checked again on the way out.
      sources: sanitizeSources(row.sources ?? []),
    })),
  };
}
