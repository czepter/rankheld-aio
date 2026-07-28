import * as pageRepo from "#server/repositories/page.repo";
import * as projectRepo from "#server/repositories/project.repo";
import { asSystem } from "#server/services/context";
import { findProjectByIdAsSystem } from "#server/services/projects/ownership";

import type { ProjectRow } from "#server/repositories/project.repo";

/**
 * Thin service wrappers for
 * server/workers/processors/rendering-detect.ts. The processor keeps its
 * own fetch/analysis/scoring logic; only the database-touching steps route
 * through here.
 */

export async function loadProjectForRenderingDetect(
  projectId: number,
): Promise<ProjectRow | null> {
  return findProjectByIdAsSystem(asSystem("rendering-detect"), projectId);
}

/**
 * Random sample of a project's distinct page URLs, moved verbatim from
 * `sampleProjectUrls` in server/workers/processors/rendering-detect.ts —
 * including its try/catch + `[]`-on-error fallback and per-project error log.
 */
export async function sampleProjectUrls(
  projectId: number,
  sampleSize: number,
): Promise<string[]> {
  try {
    const urls = await pageRepo.randomDistinctUrlSample(projectId, sampleSize);
    return urls.filter((url) => url);
  } catch (error) {
    console.error(
      `[renderingDetect] Error sampling URLs for project ${projectId}:`,
      error,
    );
    return [];
  }
}

export async function persistDetectedRenderingMode(
  projectId: number,
  mode: string,
  detectionTimestamp: Date,
): Promise<void> {
  await projectRepo.updateRenderingModeById(projectId, {
    renderingMode: mode,
    renderingDetectedAt: detectionTimestamp,
    updatedAt: detectionTimestamp,
  });
}
