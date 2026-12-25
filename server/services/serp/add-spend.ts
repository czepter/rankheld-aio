import { checkSpend } from "#server/services/spend/check";
import {
  agreedCeiling,
  hidingAmounts,
} from "#server/services/spend/owner-amounts";

import { estimateAddKeywords, type AddEstimateInput } from "./cost-estimate";

/**
 * The up-front price check of `POST …/tracked-keywords`. The first measurement
 * of new keywords runs in a queue job, so the request that creates them cannot
 * know whether anything was posted; it therefore asks "would this pass the
 * limits" before creating anything, and refuses with `cost_above_max` (422) or
 * `spend_limit_reached` (402). The job reserves again when it posts.
 *
 * `maxCostUsd` is the `maxUsd` of the estimate the caller was shown (see
 * `agreedCeiling` for a caller who may not see amounts).
 */
export async function assertAddKeywordsAffordable(
  project: {
    id: number;
    userId: string;
    defaultSerpLocationCode: number | null;
    defaultSerpLanguageCode: string | null;
  },
  input: AddEstimateInput,
  maxCostUsd: number | undefined,
): Promise<void> {
  const { estimate } = await estimateAddKeywords(project, input);
  const ceiling = await agreedCeiling(
    project.userId,
    { maxCostUsd },
    () => estimate,
  );
  await hidingAmounts(project.userId, () =>
    checkSpend(
      {
        projectId: project.id,
        ownerId: project.userId,
        userId: project.userId,
        actorReason: null,
        feature: "rank_tracking",
      },
      estimate,
      { maxCostUsd: ceiling, class: "adhoc" },
    ),
  );
}
