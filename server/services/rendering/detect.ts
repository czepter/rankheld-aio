import * as pageRepo from "#server/repositories/page.repo";
import * as projectRenderingEventRepo from "#server/repositories/project-rendering-event.repo";
import * as projectRepo from "#server/repositories/project.repo";

/**
 * Thin service wrappers for
 * server/workers/processors/rendering-detect.ts. The processor keeps its
 * own fetch/analysis/scoring logic; only the database-touching steps route
 * through here.
 */

/**
 * Random sample of a project's distinct page URLs.
 *
 * The `catch { console.error(...); return []; }` this was moved here with is
 * gone, and this is the site where that pattern did its documented damage:
 * the underlying query compiled to `ORDER BY $1`, Postgres rejected it with
 * 42P10 on every single call, the catch swallowed it, and sampling returned
 * `[]` for every project — so rendering detection never ran, on anything,
 * ever, while every run reported `success: true`. A failure that returns the
 * same value as "nothing to sample" cannot be seen from outside.
 *
 * The query was fixed; the catch that hid it for months was not. A database
 * error here is transient, so propagating it puts the job back on the queue
 * with backoff instead of silently classifying the project as having no
 * pages.
 */
export async function sampleProjectUrls(
  projectId: number,
  sampleSize: number,
): Promise<string[]> {
  const urls = await pageRepo.randomDistinctUrlSample(projectId, sampleSize);
  return urls.filter((url) => url);
}

export async function persistDetectedRenderingMode(
  projectId: number,
  mode: string,
  detectionTimestamp: Date,
): Promise<void> {
  const previous = await projectRepo.findRenderingModeById(projectId);
  await projectRepo.updateRenderingModeById(projectId, {
    renderingMode: mode,
    renderingDetectedAt: detectionTimestamp,
    updatedAt: detectionTimestamp,
  });
  // History is appended on change only: a detection that finds the same mode
  // again says nothing new.
  if (previous !== mode) {
    await projectRenderingEventRepo.insert({
      projectId,
      capturedAt: detectionTimestamp,
      renderingMode: mode,
      previousMode: previous,
    });
  }
}
