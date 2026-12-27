import * as keywordTargetPageRepo from "#server/repositories/keyword-target-page.repo";
import * as trackedKeywordGroupRepo from "#server/repositories/tracked-keyword-group.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import {
  isSerpFetchFrequency,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";
import { withOwnerLock } from "./budget";
import { recomputeSerpKeywordFrequency } from "./keyword-units";
import { assertMeasurementQuota } from "./measurement-quota";

/**
 * Relocated from server/utils/serp-keywords.ts's `updateTrackedKeyword` (Task
 * 5 of the sub-project 4 plan), database calls routed through repositories.
 * NOT wrapped in `db.transaction()` — the original was a loose sequence (one
 * UPDATE on tracked_keywords, then a separate recomputeSerpKeywordFrequency
 * read+write when active/fetchFrequency changed) and this move keeps that
 * shape unchanged.
 *
 * `keyword-target-page.repo.ts`'s `findTargetPageByProjectAndCuid` is reused
 * for the target-page lookup rather than adding a near-duplicate method.
 */
type TrackedKeywordPatchInput = {
  active?: boolean;
  targetPageId?: string | null;
  groupId?: string | null;
  fetchFrequency?: string;
};

export async function updateTrackedKeyword(
  projectId: number,
  trackedKeywordCuid: string,
  patch: TrackedKeywordPatchInput,
) {
  return withOwnerLock(projectId, async () => {
    await assertPatchWithinQuota(projectId, [trackedKeywordCuid], patch);
    return applyTrackedKeywordUpdate(projectId, trackedKeywordCuid, patch);
  });
}

/**
 * Quota check of a patch over a selection, as one change. Patches that move
 * neither `active` nor the cadence cannot raise usage; an invalid cadence is
 * left to the write, which rejects it without writing.
 */
async function assertPatchWithinQuota(
  projectId: number,
  cuids: readonly string[],
  { active, fetchFrequency }: { active?: boolean; fetchFrequency?: string },
): Promise<void> {
  if (active === undefined && fetchFrequency === undefined) return;
  if (fetchFrequency !== undefined && !isSerpFetchFrequency(fetchFrequency)) {
    return;
  }
  await assertMeasurementQuota(projectId, () => ({
    cuids: new Set(cuids),
    patch: { active, fetchFrequency },
  }));
}

async function applyTrackedKeywordUpdate(
  projectId: number,
  trackedKeywordCuid: string,
  patch: TrackedKeywordPatchInput,
): Promise<
  | { ok: true }
  | {
      ok: false;
      reason:
        | "not_found"
        | "target_page_not_found"
        | "group_not_found"
        | "invalid_fetch_frequency";
    }
> {
  const tracked = await trackedKeywordRepo.findByProjectAndCuid(
    projectId,
    trackedKeywordCuid,
  );
  if (!tracked) return { ok: false, reason: "not_found" };

  const update: Partial<{
    active: boolean;
    targetPageId: number | null;
    targetPageUrl: string | null;
    groupId: number | null;
    fetchFrequency: SerpFetchFrequency;
  }> = {};

  if (patch.active !== undefined) {
    update.active = patch.active;
  }

  if (patch.fetchFrequency !== undefined) {
    if (!isSerpFetchFrequency(patch.fetchFrequency)) {
      return { ok: false, reason: "invalid_fetch_frequency" };
    }
    update.fetchFrequency = patch.fetchFrequency;
  }

  if (patch.targetPageId !== undefined) {
    if (patch.targetPageId === null) {
      update.targetPageId = null;
      update.targetPageUrl = null;
    } else {
      const page = await keywordTargetPageRepo.findTargetPageByProjectAndCuid(
        projectId,
        patch.targetPageId,
      );
      if (!page) return { ok: false, reason: "target_page_not_found" };
      update.targetPageId = page.id;
      update.targetPageUrl = page.url;
    }
  }

  if (patch.groupId !== undefined) {
    if (patch.groupId === null) {
      update.groupId = null;
    } else {
      const group = await trackedKeywordGroupRepo.findByProjectAndCuid(
        projectId,
        patch.groupId,
      );
      if (!group) return { ok: false, reason: "group_not_found" };
      update.groupId = group.id;
    }
  }

  if (Object.keys(update).length > 0) {
    await trackedKeywordRepo.update(tracked.id, update);
  }

  if (update.active !== undefined || update.fetchFrequency !== undefined) {
    await recomputeSerpKeywordFrequency(tracked.serpKeywordId);
  }

  return { ok: true };
}

/**
 * Upper bound on how many ids a single bulk-* request may carry. Each id in
 * `bulkUpdateTrackedKeywords` costs one SELECT + one UPDATE, plus a
 * recompute when `active` changes — i.e. up to ~4 sequential DB round trips
 * per id, all inside one request/response cycle (see that function's doc
 * comment for why this isn't Promise.all or a single set-based UPDATE like
 * `bulkUpdateTrackedKeywordFetchFrequency`). 200 keeps the worst case
 * (toggling `active` on every row) at roughly 800 round trips — noticeably
 * slower than instant, but well short of a gateway timeout — while staying
 * far above what a manual multi-select in the UI would realistically target
 * in one action. `toggleAllVisible` on a large, unfiltered project can
 * exceed this; the adapters reject that with 400 rather than accept a
 * request that would otherwise time out and roll the whole batch back.
 */
export { MAX_BULK_TRACKED_KEYWORD_IDS } from "~~/shared/utils/tracked-keyword-bulk";

/**
 * Applies one patch across many tracked keywords. Delegates per-keyword to
 * updateTrackedKeyword so ownership checks, group-pin semantics and any
 * re-enqueue side effects stay in exactly one place — bulk is a loop with a
 * count, not a second write path. Keywords the project doesn't own are
 * skipped, not fatal: a stale client selection must not fail the whole
 * batch.
 *
 * Deduplicates `cuids` before looping — the UI happens to only ever supply a
 * unique selection today, but this function has no other way to guarantee
 * that, and a duplicate would otherwise inflate `updated` and redo the same
 * writes for no reason.
 *
 * The whole batch runs under the owner lock, in one transaction, like the
 * other tracking writes.
 *
 * Sequential, not Promise.all: these writes touch shared group-resolution
 * state and the batch is at most a few hundred rows (bounded by
 * MAX_BULK_TRACKED_KEYWORD_IDS at the adapter layer).
 */
export async function bulkUpdateTrackedKeywords(
  projectId: number,
  cuids: readonly string[],
  patch: {
    active?: boolean;
    targetPageId?: string | null;
    groupId?: string | null;
  },
): Promise<{ updated: number }> {
  const uniqueCuids = [...new Set(cuids)];

  return withOwnerLock(projectId, async () => {
    await assertPatchWithinQuota(projectId, uniqueCuids, {
      active: patch.active,
    });
    let updated = 0;
    for (const cuid of uniqueCuids) {
      const result = await applyTrackedKeywordUpdate(projectId, cuid, patch);
      if (result.ok) updated += 1;
    }
    return { updated };
  });
}

/**
 * Relocated from `bulk-frequency.post.ts` (Task 6 of the sub-project 4
 * plan). `isSerpFetchFrequency` validation stays the adapter's job (it needs
 * to 400 before any DB write) — this service assumes `fetchFrequency` is
 * already validated and just does the bulk update + per-unit recompute.
 */
export async function bulkUpdateTrackedKeywordFetchFrequency(
  projectId: number,
  cuids: readonly string[],
  fetchFrequency: SerpFetchFrequency,
): Promise<{ updated: number }> {
  return withOwnerLock(projectId, async () => {
    await assertPatchWithinQuota(projectId, cuids, { fetchFrequency });
    return bulkFrequencyLocked(projectId, cuids, fetchFrequency);
  });
}

async function bulkFrequencyLocked(
  projectId: number,
  cuids: readonly string[],
  fetchFrequency: SerpFetchFrequency,
): Promise<{ updated: number }> {
  const updated =
    await trackedKeywordRepo.updateFetchFrequencyByProjectAndCuids(
      projectId,
      cuids,
      fetchFrequency,
    );

  const distinctUnits = [...new Set(updated.map((r) => r.serpKeywordId))];
  for (const serpKeywordId of distinctUnits) {
    await recomputeSerpKeywordFrequency(serpKeywordId);
  }

  return { updated: updated.length };
}
