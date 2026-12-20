import * as projectRepo from "#server/repositories/project.repo";
import { requireProjectAccess } from "#server/services/projects/access";

import type { Actor } from "#server/services/context";
import type { SerpDefaultsRow } from "#server/repositories/project.repo";

// NOTE: `updateSerpDefaults` deliberately takes an already-resolved
// `projectId` rather than re-resolving ownership itself (unlike
// `getSerpDefaults`). The original serp-defaults.patch.ts reads the request
// body *after* its ownership lookup, so the adapter resolves ownership via
// `requireProjectAccess` first and reads the body second, then calls this
// function — preserving that exact order (auth -> ownership -> body read ->
// write) rather than having the service read the body before ownership is
// known.

/**
 * Service layer for server/api/projects/[cuid]/serp-defaults.{get,patch}.ts
 * (sub-project 5, workers-onto-service-layer).
 */

/**
 * `requireProjectAccess` already selects every column of the project row
 * (including `defaultSerpLocationCode`/`defaultSerpLanguageCode`), so the
 * GET side needs no separate query — moved verbatim in effect, just reusing
 * the ownership lookup's own result instead of re-querying the two columns.
 */
export async function getSerpDefaults(
  actor: Actor,
  projectCuid: string,
): Promise<SerpDefaultsRow> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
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
  projectId: number,
  input: SerpDefaultsPatchInput,
): Promise<SerpDefaultsRow> {
  const locationCode =
    typeof input.locationCode === "number" ? input.locationCode : null;
  const languageCode =
    typeof input.languageCode === "string" && input.languageCode.length > 0
      ? input.languageCode
      : null;

  const updated = await projectRepo.updateSerpDefaultsById(projectId, {
    defaultSerpLocationCode: locationCode,
    defaultSerpLanguageCode: languageCode,
  });

  return updated!;
}
