import { componentLogger } from "#server/infra/logger";

const log = componentLogger("brand-rollup");

export type BrandRollupJobData = {
  projectId: number;
  projectGscPropertyId: number;
  /** Refresh only these days; without a range the job only does a full build when one is due. */
  startDate?: string;
  endDate?: string;
  triggeredBy: string;
};

/**
 * Asks for the brand rollup of one property.
 *
 * `full` is for "the rules changed" and "nothing is built yet": the job decides
 * for itself whether a full rebuild is due (it compares the stored rules hash),
 * and while one such request waits, further ones are dropped, so editing rules
 * five times in a row rebuilds once. A request with a day range (after a sync)
 * is never dropped: each sync's days must be refreshed.
 *
 * Best effort: a failure here must never fail the sync or the rule edit.
 */
export async function enqueueBrandRollup(
  data: BrandRollupJobData & { full?: boolean },
): Promise<void> {
  const { full, ...payload } = data;
  try {
    // Imported on demand: loading the queue module must not open Redis for
    // every caller that merely imports this service.
    const { queues } = await import("#server/workers/queues");
    await queues.brandRollup.add(
      `brand-rollup-${payload.projectGscPropertyId}`,
      payload,
      full
        ? {
            deduplication: {
              id: `brand-rollup-full-${payload.projectGscPropertyId}`,
            },
          }
        : undefined,
    );
  } catch (error) {
    log.warn(
      { err: error, projectGscPropertyId: payload.projectGscPropertyId },
      "failed to enqueue brand rollup",
    );
  }
}
