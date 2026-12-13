import { defineEventHandler, getRouterParam, readRawBody } from "h3";
import { gunzipSync } from "node:zlib";

import {
  hasGotoUrls,
  isVolumePostback,
  parseSerpPayload,
  taskEchoedTag,
} from "#server/workers/lib/serp/dataforseo";
import { acceptPreviewPostback } from "#server/services/research/serp-preview";
import { isSerpPreviewTag } from "~~/shared/utils/serp-preview";
import {
  importSerpResult,
  importVolumeResult,
} from "#server/services/serp/import";
import { componentLogger } from "#server/infra/logger";

const log = componentLogger("serpPostback");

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

  // A result page preview task (RANKH-51) never reaches the measurement path:
  // the route hands its task id to a worker and answers at once. The worker
  // fetches the task and resolves goto links, so a preview with goto links
  // does not wait for the 30-minute sweep either.
  if (isSerpPreviewTag(taskEchoedTag(payload))) {
    const { queued } = await acceptPreviewPostback(
      parseSerpPayload(payload).providerTaskId,
    );
    return { ok: true, kind: "serp-preview", queued };
  }

  // Resolving goto links can take a minute for a full SERP, too long for this
  // request. The task's serp_task_log row stays open (retrievedAt unset), so
  // reconcileSerpTasks' stale sweep re-fetches it after 30 min and imports it
  // through importSerpResult, which resolves the links.
  // ponytail: sweeps run serially, so each affected SERP adds up to about a
  // minute; a dedicated queue is the upgrade if the keyword count grows.
  if (hasGotoUrls(payload)) {
    log.info("serp postback carries goto urls; deferred to reconcile sweep");
    return { ok: true, deferred: "goto-resolve" };
  }

  const result = await importSerpResult(payload, text);
  if (!result.ok) return result;
  return { ok: true };
});
