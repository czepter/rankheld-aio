import { createStorage, type Storage } from "unstorage";
import fsDriver from "unstorage/drivers/fs";

import { getEnv } from "./env";

/**
 * The process's raw-SERP-payload store, created on first use.
 *
 * This used to be a Nitro `nitro.storage` mount read through the
 * `globalThis.useStorage` auto-import. That worked in the Nitro server and
 * silently did nothing everywhere else: the worker is an esbuild bundle with no
 * Nitro runtime, so the global was `undefined`, and
 * server/services/serp/import.ts took its "storage unavailable" branch on every
 * reconcile sweep — writing the ranking row with `rawStorageKey: null` and
 * dropping the payload. Production had 11 serp_rankings rows and 0 raw keys.
 *
 * Constructing the client here instead means both entry points reach storage
 * the same way, through a normal import, and the key -> path mapping is
 * identical by construction rather than by two configs agreeing.
 *
 * ## Why not keep the nuxt.config.ts mount as well
 *
 * Nitro inlines `nitro.storage` into the build output — `.output` contained the
 * literal `{"driver":"fs","base":"./.data/serp-raw"}`. A runtime SERP_RAW_BASE
 * could never have reached the server half, so the two processes would resolve
 * different directories the moment anyone set it. One runtime resolution, here,
 * is the only version of this that cannot drift.
 *
 * The `fs` driver is deliberate: unstorage swaps drivers without touching call
 * sites, so moving these payloads to s3 later is a change to this file alone.
 */

/**
 * Resolved against `process.cwd()` — `/app` in the container, where the
 * `serp_raw_data` volume is mounted for both the app and worker services. The
 * Dockerfile creates this path as node:node before dropping to `USER node`;
 * without that the directory is root-owned and every write fails EACCES.
 */
const DEFAULT_SERP_RAW_BASE = "./.data/serp-raw";

let storage: Storage | null = null;

/** Shared store for untouched DataForSEO payloads, keyed `<id>/<date>/<task>.json`. */
export function getSerpRawStorage(): Storage {
  storage ??= createStorage({
    driver: fsDriver({ base: getEnv().SERP_RAW_BASE ?? DEFAULT_SERP_RAW_BASE }),
  });
  return storage;
}

/** Test seam: drop the memoised client so a test can vary SERP_RAW_BASE. */
export function __resetSerpRawStorageForTests(): void {
  storage = null;
}
