import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import {
  isSerpFetchFrequency,
  maxSerpFetchFrequency,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";
import { resolveUnitInput, type SerpKeywordUnitInput } from "./constants";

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
 * every active tracked_keywords row referencing it. Call after any write that
 * can change the max — a tracked_keywords insert, its fetchFrequency changing,
 * or it being (de)activated.
 */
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
  const resolved = maxSerpFetchFrequency(frequencies);

  await serpKeywordRepo.updateFetchFrequency(serpKeywordId, resolved);
}

/**
 * Create project-scoped tracked keywords, deduplicating onto shared technical
 * units. Returns the affected serp_keyword ids so the caller can enqueue a first
 * measurement.
 */
export async function createTrackedKeywords(
  projectId: number,
  keywords: readonly string[],
  opts?: {
    locationCode?: number;
    languageCode?: string;
    device?: string;
    fetchFrequency?: string;
  },
): Promise<CreateTrackedKeywordsResult> {
  const unit = resolveUnitInput(opts);
  const fetchFrequency: SerpFetchFrequency = isSerpFetchFrequency(
    opts?.fetchFrequency,
  )
    ? opts.fetchFrequency
    : "medium";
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
