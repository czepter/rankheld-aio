import * as keywordTargetPageRepo from "#server/repositories/keyword-target-page.repo";
import * as trackedKeywordGroupRepo from "#server/repositories/tracked-keyword-group.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import {
  isSerpFetchFrequency,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";
import {
  assertWithinBudget,
  checkSerpBudget,
  patchCanRaiseCost,
  patchRowsChange,
  withBudgetLock,
  type RowPatch,
} from "./budget";
import { recomputeSerpKeywordFrequency } from "./keyword-units";

/**
 * Throws `ServiceError(409)` when applying `patch` to the rows `loadRows`
 * returns would push the owner's typical monthly forecast over their budget.
 * `loadRows` only runs when the owner has a limit, and nothing is checked when
 * no row could get more expensive, so without a budget this costs a single
 * property read.
 */
async function assertPatchWithinBudget(
  projectId: number,
  loadRows: () => Promise<readonly trackedKeywordRepo.TrackedKeywordRow[]>,
  patch: RowPatch,
): Promise<void> {
  assertWithinBudget(
    await checkSerpBudget(projectId, async () => {
      const rows = await loadRows();
      if (!rows.some((row) => patchCanRaiseCost(row, patch))) return null;
      return patchRowsChange(new Set(rows.map((row) => row.cuid)), patch);
    }),
  );
}

async function loadSelectedRows(projectId: number, cuids: readonly string[]) {
  const wanted = new Set(cuids);
  return (await trackedKeywordRepo.listByProject(projectId)).filter((row) =>
    wanted.has(row.cuid),
  );
}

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

/**
 * Reactivating or raising the cadence is checked against the owner's monthly
 * SERP budget (`ServiceError(409)`); pausing, lowering and regrouping never
 * are.
 */
export async function updateTrackedKeyword(
  projectId: number,
  trackedKeywordCuid: string,
  patch: TrackedKeywordPatchInput,
) {
  return withBudgetLock(projectId, () =>
    applyTrackedKeywordUpdate(projectId, trackedKeywordCuid, patch, true),
  );
}

async function applyTrackedKeywordUpdate(
  projectId: number,
  trackedKeywordCuid: string,
  patch: TrackedKeywordPatchInput,
  checkBudget: boolean,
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

  const costPatch = {
    active: update.active,
    fetchFrequency: update.fetchFrequency,
  };
  if (checkBudget && patchCanRaiseCost(tracked, costPatch)) {
    await assertPatchWithinBudget(projectId, async () => [tracked], costPatch);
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
 * request that would otherwise time out non-transactionally, partway
 * through.
 */
export const MAX_BULK_TRACKED_KEYWORD_IDS = 200;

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
  // Reactivating is budget-checked; the check and the writes run under the
  // owner's lock. Anything else needs none.
  return patch.active === true
    ? withBudgetLock(projectId, () => bulkUpdateLocked(projectId, cuids, patch))
    : bulkUpdateLocked(projectId, cuids, patch);
}

async function bulkUpdateLocked(
  projectId: number,
  cuids: readonly string[],
  patch: {
    active?: boolean;
    targetPageId?: string | null;
    groupId?: string | null;
  },
): Promise<{ updated: number }> {
  const uniqueCuids = [...new Set(cuids)];

  // One budget check for the whole selection, not one per row: the rows add up.
  if (patch.active === true) {
    await assertPatchWithinBudget(
      projectId,
      () => loadSelectedRows(projectId, uniqueCuids),
      { active: true },
    );
  }

  let updated = 0;
  for (const cuid of uniqueCuids) {
    const result = await applyTrackedKeywordUpdate(
      projectId,
      cuid,
      patch,
      false,
    );
    if (result.ok) updated += 1;
  }
  return { updated };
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
  return withBudgetLock(projectId, () =>
    bulkFrequencyLocked(projectId, cuids, fetchFrequency),
  );
}

async function bulkFrequencyLocked(
  projectId: number,
  cuids: readonly string[],
  fetchFrequency: SerpFetchFrequency,
): Promise<{ updated: number }> {
  await assertPatchWithinBudget(
    projectId,
    () => loadSelectedRows(projectId, cuids),
    { fetchFrequency },
  );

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
