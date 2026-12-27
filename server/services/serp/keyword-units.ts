import * as projectRepo from "#server/repositories/project.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import {
  isSerpFetchFrequency,
  maxSerpFetchFrequency,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";
import { ServiceError } from "#server/services/errors";
import { planAddKeywords } from "./add-plan";
import { withOwnerLock } from "./budget";
import type { SerpKeywordUnitInput } from "./constants";
import { assertMeasurementQuota } from "./measurement-quota";
import { resolveTrackingInput } from "./tracking-defaults";

/**
 * Write paths relocated from server/utils/serp-keywords.ts (Task 5 of the
 * sub-project 4 plan), with database calls routed through
 * server/repositories/serp-keyword.repo.ts and
 * server/repositories/tracked-keyword.repo.ts. The logic itself — including
 * its loose (non-transactional) write sequence — is unchanged: neither
 * `createTrackedKeywords` nor `recomputeSerpKeywordFrequency` was ever
 * wrapped in `db.transaction()`, and this move does not add one.
 */

/** Find-or-create the technical unit for one keyword (deduplicated globally). */
async function findOrCreateSerpKeyword(
  keyword: string,
  unit: SerpKeywordUnitInput,
): Promise<{ id: number; normalizedKeyword: string } | null> {
  const normalizedKeyword = normalizeSerpKeyword(keyword);
  if (!normalizedKeyword) return null;

  const inserted = await serpKeywordRepo.insertIgnoringDuplicate({
    keyword: keyword.trim(),
    normalizedKeyword,
    locationCode: unit.locationCode,
    languageCode: unit.languageCode,
    device: unit.device,
  });

  if (inserted) return { id: inserted.id, normalizedKeyword };

  const existing = await serpKeywordRepo.findByUnit(
    normalizedKeyword,
    unit.locationCode,
    unit.languageCode,
    unit.device,
  );

  return existing ? { id: existing.id, normalizedKeyword } : null;
}

export type CreateTrackedKeywordsResult = {
  created: number;
  skipped: number;
  serpKeywordIds: number[];
};

/**
 * Re-derive a technical unit's resolved cadence: MAX(fetch_frequency) across
 * every active tracked_keywords row referencing it; without one it stays as it
 * is. Call after any write that can change the max — a tracked_keywords insert,
 * its fetchFrequency changing, or it being (de)activated.
 */
/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): the write path for
 * server/api/admin/dataforseo/tracked-keywords/[id].patch.ts — the one
 * adapter this programme carried on a direct db import for months (it
 * addresses a raw `trackedKeywords.id`, not a project cuid, so
 * `requireProjectAccess` does not apply here). Toggles `active` and
 * recomputes the technical unit's resolved cadence, returning `null` when
 * no row matched the id so the adapter can 404 without a separate lookup —
 * matching the endpoint's original `rows.length === 0` check.
 */
export type TrackedKeywordActiveUpdateResult = {
  id: number;
  serpKeywordId: number;
};

export async function updateTrackedKeywordActive(
  id: number,
  active: boolean,
): Promise<TrackedKeywordActiveUpdateResult | null> {
  const tracked = await trackedKeywordRepo.findById(id);
  if (!tracked) return null;

  return withOwnerLock(tracked.projectId, async () => {
    if (active) {
      await assertMeasurementQuota(tracked.projectId, () => ({
        cuids: new Set([tracked.cuid]),
        patch: { active },
      }));
    }
    const rows = await trackedKeywordRepo.updateReturningIdAndSerpKeywordId(
      id,
      { active },
    );
    const row = rows[0];
    if (!row) return null;

    await recomputeSerpKeywordFrequency(row.serpKeywordId);

    return row;
  });
}

export async function recomputeSerpKeywordFrequency(
  serpKeywordId: number,
): Promise<void> {
  const rows =
    await trackedKeywordRepo.listActiveFetchFrequenciesBySerpKeywordId(
      serpKeywordId,
    );

  const frequencies = rows
    .map((r) => r.fetchFrequency)
    .filter(isSerpFetchFrequency);
  // A paused unit is not measured; falling back to the default here would log
  // a switch on every pause and another on reactivation.
  if (frequencies.length === 0) return;
  const resolved = maxSerpFetchFrequency(frequencies);

  await serpKeywordRepo.updateFetchFrequency(serpKeywordId, resolved);
}

/**
 * Batched sibling of `recomputeSerpKeywordFrequency`: resolves and persists
 * `MAX(fetch_frequency)` across active `tracked_keywords` rows for every unit
 * in `serpKeywordIds` in O(1) DB round trips. Units with 0 active rows are
 * skipped so paused units keep their last cadence without logging a switch.
 */
export async function recomputeSerpKeywordFrequencies(
  serpKeywordIds: Iterable<number>,
): Promise<void> {
  const uniqueIds = [...new Set(serpKeywordIds)];
  if (uniqueIds.length === 0) return;

  const rows =
    await trackedKeywordRepo.listActiveFetchFrequenciesBySerpKeywordIds(
      uniqueIds,
    );

  const frequenciesByUnit = new Map<number, SerpFetchFrequency[]>();
  for (const row of rows) {
    if (!isSerpFetchFrequency(row.fetchFrequency)) continue;
    const list = frequenciesByUnit.get(row.serpKeywordId);
    if (list) {
      list.push(row.fetchFrequency);
    } else {
      frequenciesByUnit.set(row.serpKeywordId, [row.fetchFrequency]);
    }
  }

  const desired = new Map<number, SerpFetchFrequency>();
  for (const [serpKeywordId, frequencies] of frequenciesByUnit) {
    // A paused unit (absent from `frequenciesByUnit`) is not measured; falling
    // back to the default would log a switch on every pause and reactivation.
    desired.set(serpKeywordId, maxSerpFetchFrequency(frequencies));
  }

  if (desired.size === 0) return;
  await serpKeywordRepo.updateFetchFrequencies(desired);
}

/**
 * Create project-scoped tracked keywords, deduplicating onto shared technical
 * units. Returns the affected serp_keyword ids so the caller can enqueue a first
 * measurement.
 *
 * Whatever `opts` leaves out is filled from the project's defaults, then the
 * owner's account defaults, then the system defaults (see
 * `resolveTrackingInput`).
 */
export async function createTrackedKeywords(
  projectId: number,
  keywords: readonly string[],
  opts?: {
    locationCode?: number;
    languageCode?: string;
    fetchFrequency?: string;
  },
): Promise<CreateTrackedKeywordsResult> {
  const owner = await projectRepo.findTrackingContextById(projectId);
  if (!owner) throw new ServiceError(404, "Project not found");
  return withOwnerLock(
    projectId,
    () => createTrackedKeywordsLocked(projectId, owner, keywords, opts),
    { userId: owner.userId },
  );
}

async function createTrackedKeywordsLocked(
  projectId: number,
  owner: projectRepo.ProjectTrackingContext,
  keywords: readonly string[],
  opts?: {
    locationCode?: number;
    languageCode?: string;
    fetchFrequency?: string;
  },
): Promise<CreateTrackedKeywordsResult> {
  const { unit, fetchFrequency } = await resolveTrackingInput(owner, opts);

  // Only rows that are really new count: tracked ones, paused or not, cost
  // nothing. Planned only when the owner has a quota.
  await assertMeasurementQuota(projectId, async () => {
    const plan = await planAddKeywords(
      { ...owner, id: projectId },
      keywords,
      opts,
    );
    return { add: plan.newKeywords.length, fetchFrequency };
  });

  let created = 0;
  let skipped = 0;
  const serpKeywordIds: number[] = [];
  const seen = new Set<string>();

  for (const raw of keywords) {
    const normalizedKeyword = normalizeSerpKeyword(raw);
    if (!normalizedKeyword || seen.has(normalizedKeyword)) {
      skipped++;
      continue;
    }
    seen.add(normalizedKeyword);

    const serpKeyword = await findOrCreateSerpKeyword(raw, unit);
    if (!serpKeyword) {
      skipped++;
      continue;
    }

    const insertedTracked = await trackedKeywordRepo.insertIgnoringDuplicate({
      projectId,
      serpKeywordId: serpKeyword.id,
      keyword: raw.trim(),
      normalizedKeyword,
      source: "manual",
      fetchFrequency,
    });

    if (insertedTracked) {
      created++;
      serpKeywordIds.push(serpKeyword.id);
      await recomputeSerpKeywordFrequency(serpKeyword.id);
    } else {
      skipped++;
    }
  }

  return { created, skipped, serpKeywordIds };
}
