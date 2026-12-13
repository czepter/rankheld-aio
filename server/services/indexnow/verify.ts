import { safeFetch, type SafeFetch } from "#server/infra/outbound/safe-fetch";
import {
  indexNowKeyLocation,
  INDEXNOW_REQUEST_TIMEOUT_MS,
} from "~~/shared/utils/indexnow";

const MAX_KEY_FILE_BYTES = 1024;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);

/**
 * What a failed check says. `http_<status>` carries the final status, for
 * example `http_404`.
 */
export type KeyFileError =
  | `http_${number}`
  | "key_mismatch"
  | "not_text_plain"
  | "too_large"
  | "redirect_other_host"
  | "too_many_redirects"
  | "timeout"
  | "fetch_failed";

export type KeyFileCheck = { ok: true } | { ok: false; error: KeyFileError };

export type KeyFileVerifier = (
  host: string,
  key: string,
) => Promise<KeyFileCheck>;

/**
 * Fetches `https://<host>/<key>.txt` and compares its body with the key. A
 * redirect is followed only while it stays on the same host, so a request
 * never reaches another host on the way.
 */
export function createKeyFileVerifier(
  fetchUrl: SafeFetch = safeFetch,
): KeyFileVerifier {
  return async (host, key) => {
    let url = indexNowKeyLocation(host, key);

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const result = await fetchUrl(url, {
        maxRedirects: 0,
        maxBytes: MAX_KEY_FILE_BYTES,
        timeoutMs: INDEXNOW_REQUEST_TIMEOUT_MS,
        readBody: ({ status, contentType }) =>
          status === 200 && /^text\/plain\b/i.test(contentType ?? ""),
      });

      if (result.error) {
        return {
          ok: false,
          error: result.error.code === "TIMEOUT" ? "timeout" : "fetch_failed",
        };
      }
      const status = result.finalStatus ?? 0;

      if (REDIRECT_STATUS_CODES.has(status)) {
        const location = result.headers.get("location");
        if (!location || !URL.canParse(location, url)) {
          return { ok: false, error: `http_${status}` };
        }
        const next = new URL(location, url);
        if (next.hostname.toLowerCase() !== host.toLowerCase()) {
          return { ok: false, error: "redirect_other_host" };
        }
        url = next.href;
        continue;
      }

      if (status !== 200) return { ok: false, error: `http_${status}` };
      if (result.truncated) return { ok: false, error: "too_large" };
      if (!result.body) return { ok: false, error: "not_text_plain" };
      if (result.body.toString("utf8").trim() !== key) {
        return { ok: false, error: "key_mismatch" };
      }
      return { ok: true };
    }

    return { ok: false, error: "too_many_redirects" };
  };
}

export const verifyKeyFile: KeyFileVerifier = createKeyFileVerifier();
