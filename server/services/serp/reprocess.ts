import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import { parseSerpPayload } from "#server/workers/lib/serp/dataforseo";
import { getSerpRawStorage } from "#server/infra/serp-raw-storage";
import { componentLogger } from "#server/infra/logger";

const log = componentLogger("serpReprocess");

export type ReprocessOutcome =
  { ok: true } | { ok: false; reason: "raw-missing" | "parse-error" };

/**
 * Backfill: re-parse one already-stored raw DataForSEO payload and update
 * that `serp_rankings` row's derived columns with the current parser's
 * output (see server/workers/lib/serp/dataforseo.ts parseSerpPayload).
 *
 * Uses `updateRankingPayloadExtras`, not `upsertRanking` — this must not
 * touch `fetchedAt`/`providerTaskId`/`rawStorageKey`, which `upsertRanking`
 * always rewrites on every call. Doing so here would corrupt `measuredAt`
 * (SerpSnapshot reads `fetchedAt` as "when was this actually measured") on
 * every historical row the backfill touches.
 *
 * Driven by scripts/serp-reprocess-raw.ts, a one-time maintenance pass —
 * not a live product flow, so this is a plain function, not a queue job.
 */
export async function reprocessStoredRawPayload(row: {
  serpKeywordId: number;
  date: string;
  rawStorageKey: string;
}): Promise<ReprocessOutcome> {
  const raw = await getSerpRawStorage().getItem(row.rawStorageKey);
  if (raw === null || raw === undefined || raw === "") {
    log.warn(
      {
        serpKeywordId: row.serpKeywordId,
        date: row.date,
        key: row.rawStorageKey,
      },
      "reprocess: raw payload missing from storage",
    );
    return { ok: false, reason: "raw-missing" };
  }

  // unstorage's fs driver returns the raw string as written; some drivers /
  // future backends may already hand back a parsed value for a `.json` key —
  // tolerate either rather than assuming one.
  let payload: unknown;
  try {
    payload = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch (error) {
    log.warn(
      {
        serpKeywordId: row.serpKeywordId,
        date: row.date,
        key: row.rawStorageKey,
        err: error,
      },
      "reprocess: stored raw payload is not valid JSON",
    );
    return { ok: false, reason: "parse-error" };
  }

  const parsed = parseSerpPayload(payload);

  await serpRankingRepo.updateRankingPayloadExtras({
    serpKeywordId: row.serpKeywordId,
    date: row.date,
    items: parsed.items,
    features: parsed.features,
    featureItems: parsed.featureItems,
    resultCount: parsed.resultCount,
    seResultsCount: parsed.seResultsCount,
    checkUrl: parsed.checkUrl,
    itemTypes: parsed.itemTypes,
    spellCorrection: parsed.spellCorrection,
    refinementChips: parsed.refinementChips,
    topDomain: parsed.items[0]?.domain ?? null,
    topDomainRank: parsed.items[0]?.rank ?? null,
  });

  return { ok: true };
}
