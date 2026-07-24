import { defineEventHandler, getRouterParam, readRawBody } from "h3";
import { gunzipSync } from "node:zlib";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import {
  keywordSearchVolume,
  serpKeywords,
  serpRankings,
  trackedKeywords,
} from "#server/db/schema.postgres";
import {
  isVolumePostback,
  parseSerpPayload,
  parseVolumePayload,
} from "#server/workers/lib/serp/dataforseo";
import {
  createSerpMeasurementCompleteEvent,
  publishProjectEvent,
} from "#server/utils/events";
import { recordWorkerTaskEvent } from "#server/utils/worker-task-audit";

/**
 * DataForSEO postback receiver (public route — secured by a secret path
 * segment). Standard queue delivers each finished task here as gzip JSON. We
 * write the shared top-100 ONCE per technical unit (serp_keyword_id); per-project
 * position is derived on read. Idempotent on (serp_keyword_id, date).
 */
export default defineEventHandler(async (event) => {
  const secret = getRouterParam(event, "secret");
  const expected = process.env.DATAFORSEO_POSTBACK_SECRET;
  if (!expected || secret !== expected) {
    throw createError({ statusCode: 403 });
  }

  // h3 v2's readRawBody(event, false) resolves via event.req.arrayBuffer(),
  // giving a plain Uint8Array — never a Node Buffer, so Buffer.isBuffer()
  // must not gate this branch (it did, and silently produced an empty
  // string here on every real postback).
  const raw = await readRawBody(event, false);
  const bytes =
    raw instanceof Uint8Array
      ? Buffer.from(raw)
      : Buffer.isBuffer(raw)
        ? raw
        : null;
  let text: string;
  if (bytes) {
    try {
      text = gunzipSync(bytes).toString("utf8");
    } catch {
      text = bytes.toString("utf8");
    }
  } else {
    text = typeof raw === "string" ? raw : "";
  }

  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw createError({ statusCode: 400, message: "Invalid JSON" });
  }

  if (isVolumePostback(payload)) {
    const rows = parseVolumePayload(payload);
    let upserted = 0;
    for (const row of rows) {
      if (row.locationCode === null || row.languageCode === null) {
        console.warn(
          `[serp] Volume row skipped — missing location/language for keyword "${row.keyword}"`,
        );
        continue;
      }
      await db
        .insert(keywordSearchVolume)
        .values({
          normalizedKeyword: row.keyword,
          locationCode: row.locationCode,
          languageCode: row.languageCode,
          searchVolume: row.searchVolume,
          cpc: row.cpc,
          competitionIndex: row.competitionIndex,
          monthlySearches: row.monthlySearches,
          fetchedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: [
            keywordSearchVolume.normalizedKeyword,
            keywordSearchVolume.locationCode,
            keywordSearchVolume.languageCode,
          ],
          set: {
            searchVolume: row.searchVolume,
            cpc: row.cpc,
            competitionIndex: row.competitionIndex,
            monthlySearches: row.monthlySearches,
            fetchedAt: new Date(),
          },
        });
      upserted += 1;
    }

    await recordWorkerTaskEvent({
      source: "api",
      eventType: "completed",
      taskName: "search-volume-fetch",
      status: "success",
      summary: { rows: rows.length, upserted },
    });

    return { ok: true, kind: "volume", rows: rows.length, upserted };
  }

  const parsed = parseSerpPayload(payload);
  const serpKeywordId = Number(parsed.tag.split(":")[1]);
  if (!Number.isFinite(serpKeywordId)) {
    // Unknown tag — acknowledge so DataForSEO does not retry.
    return { ok: false, reason: "unresolved-tag" };
  }

  const date = new Date().toISOString().slice(0, 10);

  // Keep the untouched payload for reprocessing if parsing logic changes
  // later — the DB row only ever holds today's derived subset. providerTaskId
  // comes from the postback body, so it's untrusted input; strip anything
  // that isn't safe in a storage key before it's used as a path segment.
  const safeTaskId =
    parsed.providerTaskId?.replace(/[^A-Za-z0-9_-]/g, "") || "unknown";
  const rawStorageKey = `${serpKeywordId}/${date}/${safeTaskId}.json`;
  await useStorage("serpRaw").setItem(rawStorageKey, text);

  await db
    .insert(serpRankings)
    .values({
      serpKeywordId,
      date,
      items: parsed.items,
      features: parsed.features,
      resultCount: parsed.resultCount,
      providerTaskId: parsed.providerTaskId,
      rawStorageKey,
    })
    .onConflictDoUpdate({
      target: [serpRankings.serpKeywordId, serpRankings.date],
      set: {
        items: parsed.items,
        features: parsed.features,
        resultCount: parsed.resultCount,
        providerTaskId: parsed.providerTaskId,
        rawStorageKey,
        fetchedAt: new Date(),
      },
    });

  await db
    .update(serpKeywords)
    .set({ lastMeasuredAt: new Date() })
    .where(eq(serpKeywords.id, serpKeywordId));

  await recordWorkerTaskEvent({
    source: "api",
    eventType: "completed",
    taskName: "serp-fetch",
    status: "success",
    summary: {
      serpKeywordId,
      cost: parsed.cost,
      resultCount: parsed.resultCount,
      providerTaskId: parsed.providerTaskId,
    },
  });

  const trackingProjects = await db
    .select({ projectId: trackedKeywords.projectId })
    .from(trackedKeywords)
    .where(eq(trackedKeywords.serpKeywordId, serpKeywordId));

  await Promise.all(
    trackingProjects.map((row) =>
      publishProjectEvent(
        row.projectId,
        createSerpMeasurementCompleteEvent(serpKeywordId, date),
      ),
    ),
  );

  return { ok: true };
});
