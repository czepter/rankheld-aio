import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import type { SerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";
import {
  normalizeSerpKeyword,
  serpKeywordUnitKey,
} from "~~/shared/utils/serp-keyword-normalize";
import type { SerpKeywordUnitInput } from "./constants";
import {
  resolveTrackingInput,
  type RequestedTracking,
  type TrackingOwner,
} from "./tracking-defaults";

export type AddPlan = {
  unit: SerpKeywordUnitInput;
  fetchFrequency: SerpFetchFrequency;
  /** Raw (trimmed) keywords that become new tracking rows. */
  newKeywords: string[];
  alreadyTracked: number;
};

/**
 * What adding `keywords` to a project would do: which become new tracking rows
 * and which the project already tracks as the same unit. Normalises and
 * deduplicates exactly as `createTrackedKeywords` does, and resolves device,
 * cadence, location and language through the same default chain.
 */
export async function planAddKeywords(
  project: TrackingOwner & { id: number },
  keywords: readonly string[],
  requested?: RequestedTracking,
): Promise<AddPlan> {
  const { unit, fetchFrequency } = await resolveTrackingInput(
    project,
    requested,
  );

  const candidates = new Map<string, string>();
  for (const raw of keywords) {
    const normalized = normalizeSerpKeyword(raw);
    if (!normalized || candidates.has(normalized)) continue;
    candidates.set(normalized, raw.trim());
  }

  // A project already tracking the unit — active or paused — makes the insert
  // a no-op (unique project × unit), so it triggers no task.
  const trackedRows = (
    await trackedKeywordRepo.listByProject(project.id)
  ).filter((row) => candidates.has(row.normalizedKeyword));
  const trackedUnits = await serpKeywordRepo.findByIds([
    ...new Set(trackedRows.map((row) => row.serpKeywordId)),
  ]);
  const alreadyTrackedKeys = new Set(
    trackedUnits.map((row) =>
      serpKeywordUnitKey({
        normalizedKeyword: row.normalizedKeyword,
        locationCode: row.locationCode,
        languageCode: row.languageCode,
        device: row.device as typeof unit.device,
      }),
    ),
  );

  const newKeywords: string[] = [];
  let alreadyTracked = 0;
  for (const [normalizedKeyword, raw] of candidates) {
    if (
      alreadyTrackedKeys.has(serpKeywordUnitKey({ normalizedKeyword, ...unit }))
    ) {
      alreadyTracked += 1;
    } else {
      newKeywords.push(raw);
    }
  }

  return { unit, fetchFrequency, newKeywords, alreadyTracked };
}
