import * as projectRepo from "#server/repositories/project.repo";
import { requireOwnedProject } from "#server/services/projects/ownership";

import type { Actor } from "#server/services/context";
import type { SerpDefaultsRow } from "#server/repositories/project.repo";

/**
 * Service layer for server/api/projects/[cuid]/serp-defaults.{get,patch}.ts
 * (sub-project 5, workers-onto-service-layer).
 */

/**
 * `requireOwnedProject` already selects every column of the project row
 * (including `defaultSerpLocationCode`/`defaultSerpLanguageCode`), so the
 * GET side needs no separate query — moved verbatim in effect, just reusing
 * the ownership lookup's own result instead of re-querying the two columns.
 */
export async function getSerpDefaults(
  actor: Actor,
  projectCuid: string,
): Promise<SerpDefaultsRow> {
  const project = await requireOwnedProject(actor, projectCuid);
  return {
    defaultSerpLocationCode: project.defaultSerpLocationCode,
    defaultSerpLanguageCode: project.defaultSerpLanguageCode,
  };
}

export type SerpDefaultsPatchInput = {
  locationCode?: number | null;
  languageCode?: string | null;
};

/**
 * Moved verbatim from serp-defaults.patch.ts: `locationCode` passes through
 * only when it is a `number`; `languageCode` passes through only when it is
 * a non-empty `string`; anything else (including `undefined`) normalizes to
 * `null`.
 */
export async function updateSerpDefaults(
  actor: Actor,
  projectCuid: string,
  input: SerpDefaultsPatchInput,
): Promise<SerpDefaultsRow> {
  const project = await requireOwnedProject(actor, projectCuid);

  const locationCode =
    typeof input.locationCode === "number" ? input.locationCode : null;
  const languageCode =
    typeof input.languageCode === "string" && input.languageCode.length > 0
      ? input.languageCode
      : null;

  const updated = await projectRepo.updateSerpDefaultsById(project.id, {
    defaultSerpLocationCode: locationCode,
    defaultSerpLanguageCode: languageCode,
  });

  return updated!;
}
