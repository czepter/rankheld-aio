import { createHash, timingSafeEqual } from "node:crypto";
import { defineEventHandler, getRouterParam } from "h3";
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
import {
  PayloadTooLargeError,
  readBoundedRawBody,
} from "#server/utils/read-bounded-body";

const log = componentLogger("serpPostback");

/** Upper bound for incoming compressed/uncompressed postback bodies (16 MiB). */
export const POSTBACK_MAX_BYTES = 16 * 1024 * 1024;

/**
 * Constant-time comparison of the postback path secret against the configured
 * secret. Hashing both sides to fixed-length SHA-256 digests prevents leaking
 * the expected secret's length via early returns.
 */
export function verifyPostbackSecret(
  provided: string | undefined,
  expected: string | undefined,
): boolean {
  if (!provided || !expected) return false;
  const providedDigest = createHash("sha256").update(provided).digest();
  const expectedDigest = createHash("sha256").update(expected).digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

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
  if (!verifyPostbackSecret(secret, expected)) {
    throw createError({ statusCode: 403 });
  }

  // Stream with a hard byte ceiling so chunked requests without Content-Length
  // cannot buffer unbounded memory before the size check runs.
  let bytes: Buffer;
  try {
    bytes = await readBoundedRawBody(event, POSTBACK_MAX_BYTES);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      throw createError({ statusCode: 413, message: "Payload too large" });
    }
    throw error;
  }

  let text: string;
  const isGzip = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (isGzip) {
    try {
      text = gunzipSync(bytes, {
        maxOutputLength: POSTBACK_MAX_BYTES,
      }).toString("utf8");
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        (error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE"
      ) {
        throw createError({ statusCode: 413, message: "Payload too large" });
      }
      throw createError({ statusCode: 400, message: "Invalid gzip body" });
    }
  } else {
    text = bytes.toString("utf8");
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
