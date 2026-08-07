import { defineEventHandler, getRouterParam, readRawBody } from "h3";
import { gunzipSync } from "node:zlib";

import { isVolumePostback } from "#server/workers/lib/serp/dataforseo";
import {
  importSerpResult,
  importVolumeResult,
} from "#server/services/serp/import";

/**
 * DataForSEO postback receiver (public route — secured by a secret path
 * segment). Standard queue delivers each finished task here as gzip JSON.
 * Parsing/upsert logic lives in server/services/serp/import.ts, shared with
 * the reconcile sweep (server/workers/processors/serp-reconcile.ts) so both
 * delivery paths write through one code path.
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
    const result = await importVolumeResult(payload);
    return { ok: true, kind: "volume", ...result };
  }

  const result = await importSerpResult(payload, text);
  if (!result.ok) return result;
  return { ok: true };
});
