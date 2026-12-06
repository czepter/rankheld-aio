import { matchPattern } from "#server/services/crawl/robots-txt";

import { MAX_URL_LENGTH } from "./limits";

const TRACKING_PARAMETER =
  /^(?:utm_.*|gclid|gbraid|wbraid|dclid|fbclid|msclkid|mc_cid|mc_eid|_ga|_gl)$/i;

/** Files that are never requested: they hold no page. */
const ASSET_EXTENSIONS = new Set(
  (
    "jpg jpeg png gif webp avif svg ico bmp tif tiff heic " +
    "woff woff2 ttf otf eot " +
    "css js mjs cjs map json xml rss atom txt csv " +
    "mp3 mp4 m4a m4v mov avi mkv webm ogg ogv wav flac " +
    "zip gz tgz bz2 xz 7z rar tar dmg exe msi apk iso bin " +
    "pdf doc docx xls xlsx ppt pptx odt ods odp rtf epub ics vcf wasm"
  ).split(" "),
);

function parameterName(pair: string): string {
  const name = pair.split("=", 1)[0]!;
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/**
 * The one spelling a URL is queued and stored under: lower-case scheme and
 * host, no fragment, no default port, no tracking parameters. `null` for
 * anything the audit cannot request.
 */
export function normalizeAuditUrl(value: string, base?: string): string | null {
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== "80" && url.port !== "443") return null;

  url.hostname = url.hostname.replace(/\.$/, "");
  url.hash = "";
  url.search = url.search
    .slice(1)
    .split("&")
    .filter((pair) => !TRACKING_PARAMETER.test(parameterName(pair)))
    .join("&");

  return url.href.length > MAX_URL_LENGTH ? null : url.href;
}

/** Whether a URL in scope may be requested as a page at all. */
export function isPageUrl(url: string): boolean {
  const { pathname } = new URL(url);
  if (pathname.startsWith("/cdn-cgi/")) return false;
  const file = pathname.slice(pathname.lastIndexOf("/") + 1);
  const dot = file.lastIndexOf(".");
  return dot === -1 || !ASSET_EXTENSIONS.has(file.slice(dot + 1).toLowerCase());
}

export function isExcluded(url: string, patterns: string[]): boolean {
  const { pathname, search } = new URL(url);
  return patterns.some((pattern) => matchPattern(pattern, pathname + search));
}

/** A host with and without `www.`. */
export function wwwVariants(host: string): string[] {
  const bare = host.replace(/^www\./, "");
  return [bare, `www.${bare}`];
}
