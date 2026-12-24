import { isoWeekStart } from "~~/shared/utils/ai-visibility";

/**
 * The job of one project's week. The job id keeps a second one from queueing;
 * the run row (one per project and week) keeps a second one from paying.
 */
export async function enqueueAiVisibilityRun(
  project: { id: number; cuid: string },
  trigger: "weekly" | "initial",
  now: Date = new Date(),
): Promise<void> {
  const { queues } = await import("#server/workers/queues");
  const jobId = `ai-visibility-${project.id}-${isoWeekStart(now)}`;
  // Switching on again after a skipped run: the finished job would otherwise
  // block its id. An active job is locked and stays.
  if (trigger === "initial") await queues.aiVisibilityRun.remove(jobId);
  await queues.aiVisibilityRun.add(
    jobId,
    {
      projectCuid: project.cuid,
      projectId: project.id,
      trigger,
      triggeredBy: `ai-visibility-${trigger}`,
    },
    { jobId, attempts: 1 },
  );
}
