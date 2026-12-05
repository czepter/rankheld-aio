/**
 * Every request of a run goes through here: it waits for the host's slot,
 * follows no redirect by itself and answers a 429 with one patient retry.
 */

import type {
  SafeFetch,
  SafeFetchOptions,
  SafeFetchResult,
} from "#server/infra/outbound/safe-fetch";

import { isMitigated } from "./blocking";
import { AUDIT_USER_AGENT, REQUEST_TIMEOUT_MS } from "./limits";
import { retryAfterMs, type Sleep, type WaitForSlot } from "./politeness";
import { normalizeAuditUrl } from "./urls";

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

export type GetOptions = Pick<
  SafeFetchOptions,
  "maxBytes" | "readBody" | "timeoutMs"
>;

export type AuditHttp = {
  get(url: string, options?: GetOptions): Promise<SafeFetchResult>;
};

export function createAuditHttp(deps: {
  fetch: SafeFetch;
  waitForSlot: WaitForSlot;
  sleep: Sleep;
  now: () => number;
  signal: AbortSignal;
  /** Rejects when the run must stop. */
  beforeRequest: () => Promise<void>;
  /** Time about to be spent waiting out a 429. */
  onWait: (ms: number) => Promise<void>;
}): AuditHttp {
  const { signal } = deps;

  async function once(url: string, options: GetOptions) {
    await deps.waitForSlot(new URL(url).hostname, signal);
    await deps.beforeRequest();
    signal.throwIfAborted();
    const result = await deps.fetch(url, {
      timeoutMs: REQUEST_TIMEOUT_MS,
      ...options,
      maxRedirects: 0,
      userAgent: AUDIT_USER_AGENT,
      signal,
    });
    signal.throwIfAborted();
    return result;
  }

  return {
    async get(url, options = {}) {
      const result = await once(url, options);
      if (result.finalStatus !== 429 || isMitigated(result.headers)) {
        return result;
      }
      const wait = retryAfterMs(result.headers, deps.now());
      await deps.onWait(wait);
      await deps.sleep(wait, signal);
      return once(url, options);
    },
  };
}

/** The absolute target of a redirect answer, `null` for any other answer. */
export function redirectTarget(
  result: SafeFetchResult,
  url: string,
): string | null {
  if (!result.finalStatus || !REDIRECTS.has(result.finalStatus)) return null;
  const location = result.headers.get("location");
  return location && URL.canParse(location, url)
    ? new URL(location, url).href
    : null;
}

export type Followed =
  | { kind: "response"; url: string; result: SafeFetchResult }
  /** The chain leads to a URL the caller does not allow; it was not asked. */
  | { kind: "refused"; url: string }
  | { kind: "too_many" };

/** Follows redirects one by one, asking before each request. */
export async function follow(
  http: AuditHttp,
  start: string,
  options: GetOptions & {
    maxRedirects: number;
    allowed: (url: string) => boolean | Promise<boolean>;
  },
): Promise<Followed> {
  const { maxRedirects, allowed, ...get } = options;
  let url = start;
  for (let followed = 0; ; followed += 1) {
    if (!(await allowed(url))) return { kind: "refused", url };
    const result = await http.get(url, get);
    const target = redirectTarget(result, url);
    if (target === null) return { kind: "response", url, result };
    if (followed >= maxRedirects) return { kind: "too_many" };
    const next = normalizeAuditUrl(target);
    if (!next) return { kind: "refused", url: target };
    url = next;
  }
}
