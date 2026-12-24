import * as resultRepo from "#server/repositories/ai-visibility-result.repo";
import * as runRepo from "#server/repositories/ai-visibility-run.repo";
import type { Actor } from "#server/services/context";
import type {
  AiVisibilityResultDto,
  AiVisibilityResultsDto,
} from "~~/shared/types/ai-visibility";

import { requireAiVisibilityProject } from "./gate";

type ResultListRow = Awaited<ReturnType<typeof resultRepo.listLatest>>[number];

export function toResultDto(row: ResultListRow): AiVisibilityResultDto {
  return {
    questionCuid: row.questionCuid,
    questionState: row.questionState,
    versionId: row.versionId,
    questionText: row.questionText,
    engine: row.engine,
    periodStart: row.periodStart,
    runCreatedAt: row.runCreatedAt.toISOString(),
    state: row.state,
    mentioned: row.mentioned,
    linked: row.linked,
    failureCode: row.failureCode,
    date: (row.checkedAt ?? row.postedAt).toISOString(),
  };
}

/** The latest result of every question and engine, paused ones included. */
export async function getAiVisibilityResults(
  actor: Actor,
  projectCuid: string,
): Promise<AiVisibilityResultsDto> {
  const project = await requireAiVisibilityProject(
    actor,
    projectCuid,
    "project.read",
  );
  const [run, rows] = await Promise.all([
    runRepo.findLatest(project.id),
    resultRepo.listLatest(project.id),
  ]);
  return {
    latestRun: run
      ? {
          periodStart: run.periodStart,
          createdAt: run.createdAt.toISOString(),
          state: run.state,
          skipReason: run.skipReason,
        }
      : null,
    results: rows.map(toResultDto),
  };
}
