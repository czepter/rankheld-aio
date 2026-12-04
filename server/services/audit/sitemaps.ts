import { promisify } from "node:util";
import { gunzip } from "node:zlib";

import { SITEMAP_MAX_BYTES } from "#server/infra/outbound/safe-fetch";

import { follow, type AuditHttp } from "./http";
import {
  MAX_START_REDIRECTS,
  SITEMAP_MAX_DEPTH,
  SITEMAP_MAX_FILES,
  SITEMAP_TIMEOUT_MS,
} from "./limits";
import { normalizeAuditUrl } from "./urls";

const unzip = promisify(gunzip);

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function decodeEntities(value: string): string {
  return value.replace(
    /&(#x[0-9a-f]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos);/gi,
    (whole, name: string) => {
      if (name[0] !== "#") return ENTITIES[name.toLowerCase()]!;
      const code =
        name[1]!.toLowerCase() === "x"
          ? Number.parseInt(name.slice(2), 16)
          : Number(name.slice(1));
      return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    },
  );
}

/**
 * The text of every `<loc>`. Scanned by hand: a full XML tree of a 10 MB file
 * would stall the worker's other jobs.
 */
export function* sitemapLocations(xml: string): Generator<string> {
  let at = 0;
  for (;;) {
    const open = xml.indexOf("<loc>", at);
    if (open === -1) return;
    const close = xml.indexOf("</loc>", open + 5);
    if (close === -1) return;
    at = close + 6;
    let value = xml.slice(open + 5, close).trim();
    if (value.startsWith("<![CDATA[") && value.endsWith("]]>")) {
      value = value.slice(9, -3).trim();
    } else {
      value = decodeEntities(value);
    }
    if (value) yield value;
  }
}

async function documentText(body: Buffer): Promise<string | null> {
  if (body[0] !== 0x1f || body[1] !== 0x8b) return body.toString("utf8");
  try {
    const raw = await unzip(body, { maxOutputLength: SITEMAP_MAX_BYTES });
    return raw.toString("utf8");
  } catch {
    return null;
  }
}

/**
 * Adds to `found` the page URLs in scope that the sitemaps name, at most `cap`
 * in all. A file that cannot be read is skipped. When a request throws, what
 * was found until then is already there.
 */
export async function readSitemapUrls(input: {
  http: AuditHttp;
  roots: string[];
  /** Whether a sitemap file may be requested. */
  mayFetch: (url: string) => Promise<boolean>;
  inScope: (url: string) => boolean;
  cap: number;
  found: Set<string>;
}): Promise<void> {
  const { http, mayFetch, inScope, cap, found } = input;
  const seen = new Set<string>();
  const queue: { url: string; depth: number }[] = [];
  const enqueue = (value: string, depth: number) => {
    const url = normalizeAuditUrl(value);
    if (!url || seen.has(url) || seen.size >= SITEMAP_MAX_FILES) return;
    seen.add(url);
    queue.push({ url, depth });
  };
  for (const root of input.roots) enqueue(root, 1);

  for (let next = 0; next < queue.length && found.size < cap; next += 1) {
    const { url, depth } = queue[next]!;
    const followed = await follow(http, url, {
      maxRedirects: MAX_START_REDIRECTS,
      allowed: mayFetch,
      maxBytes: SITEMAP_MAX_BYTES,
      timeoutMs: SITEMAP_TIMEOUT_MS,
      readBody: () => true,
    });
    if (followed.kind !== "response") continue;
    const { result } = followed;
    const status = result.finalStatus ?? 0;
    if (result.error || status < 200 || status > 299) continue;
    if (!result.body || result.truncated) continue;

    const xml = await documentText(result.body);
    if (xml === null) continue;
    const isIndex = xml.includes("<sitemapindex");

    for (const location of sitemapLocations(xml)) {
      if (isIndex) {
        if (depth < SITEMAP_MAX_DEPTH) enqueue(location, depth + 1);
        continue;
      }
      const page = normalizeAuditUrl(location);
      if (page && inScope(page)) found.add(page);
      if (found.size >= cap) break;
    }
  }
}
