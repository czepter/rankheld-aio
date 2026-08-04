import * as keywordTargetPageRepo from "#server/repositories/keyword-target-page.repo";
import * as trackedKeywordGroupRepo from "#server/repositories/tracked-keyword-group.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { isSerpFetchFrequency, type SerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";
import { recomputeSerpKeywordFrequency } from "./keyword-units";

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
export async function updateTrackedKeyword(
  projectId: number,
  trackedKeywordCuid: string,
  patch: {
    active?: boolean;
    targetPageId?: string | null;
    groupId?: string | null;
    fetchFrequency?: string;
  },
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
 * Applies one patch across many tracked keywords. Delegates per-keyword to
 * updateTrackedKeyword so ownership checks, group-pin semantics and any
 * re-enqueue side effects stay in exactly one place — bulk is a loop with a
 * count, not a second write path. Keywords the project doesn't own are
 * skipped, not fatal: a stale client selection must not fail the whole
 * batch.
 *
 * Sequential, not Promise.all: these writes touch shared group-resolution
 * state and the batch is at most a few hundred rows.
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
  let updated = 0;
  for (const cuid of cuids) {
    const result = await updateTrackedKeyword(projectId, cuid, patch);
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
  const updated = await trackedKeywordRepo.updateFetchFrequencyByProjectAndCuids(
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
