import { componentLogger } from "#server/infra/logger";

const log = componentLogger("isolatedSteps");

/**
 * Runs the steps one after the other; one that fails does not skip the ones
 * after it. Returns what each successful step gave, and throws once at the end
 * when any failed, so the job is still recorded as failed.
 */
export async function runIsolatedSteps<
  Steps extends Record<string, () => Promise<unknown>>,
>(
  steps: Steps,
): Promise<{ [K in keyof Steps]: Awaited<ReturnType<Steps[K]>> }> {
  const results: Record<string, unknown> = {};
  const failed: { step: string; error: unknown }[] = [];
  for (const [step, run] of Object.entries(steps)) {
    try {
      results[step] = await run();
    } catch (error) {
      log.error({ err: error, step }, "step failed");
      failed.push({ step, error });
    }
  }
  if (failed.length > 0) {
    throw new AggregateError(
      failed.map((entry) => entry.error),
      `Failed steps: ${failed.map((entry) => entry.step).join(", ")}`,
    );
  }
  return results as { [K in keyof Steps]: Awaited<ReturnType<Steps[K]>> };
}
