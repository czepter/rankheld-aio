import type { AiVisibilitySource } from "~~/shared/types/ai-visibility";
import {
  AI_VISIBILITY_MAX_ANSWER_LENGTH,
  AI_VISIBILITY_MAX_SOURCE_TITLE_LENGTH,
  AI_VISIBILITY_MAX_SOURCES,
  AI_VISIBILITY_MAX_URL_LENGTH,
} from "~~/shared/utils/ai-visibility";

/**
 * Foreign content before it is stored: plain text without control characters,
 * capped, and only http(s) URLs. Nothing here is ever treated as HTML.
 */

// Control characters except line breaks and tabs, and the bidi overrides.
const UNSAFE_CHARS = /(?![\n\t])[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu;

export function sanitizeText(value: string, maxLength: number): string {
  const clean = value.replace(/\r\n?/g, "\n").replace(UNSAFE_CHARS, "").trim();
  // By code point, so no character is cut in half.
  return clean.length <= maxLength
    ? clean
    : Array.from(clean).slice(0, maxLength).join("");
}

export function sanitizeUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.href.length > AI_VISIBILITY_MAX_URL_LENGTH ? null : url.href;
  } catch {
    return null;
  }
}

export function sanitizeAnswerText(value: string): string {
  return sanitizeText(value, AI_VISIBILITY_MAX_ANSWER_LENGTH);
}

export function sanitizeSources(
  sources: readonly AiVisibilitySource[],
): AiVisibilitySource[] {
  const kept: AiVisibilitySource[] = [];
  for (const source of sources) {
    const url = sanitizeUrl(source.url);
    if (!url) continue;
    kept.push({
      url,
      title: sanitizeText(source.title, AI_VISIBILITY_MAX_SOURCE_TITLE_LENGTH),
      // From the URL, not from what the provider claims.
      domain: new URL(url).hostname,
    });
    if (kept.length === AI_VISIBILITY_MAX_SOURCES) break;
  }
  return kept;
}
