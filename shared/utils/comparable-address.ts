/**
 * Two addresses of one page, written differently, get one key (RANKH-55, the
 * fix list). The provider and the project's own `pages` rows differ in the
 * scheme, a leading `www.`, a trailing slash and the percent-encoding of the
 * path; none of that makes a different page. The query stays: it can.
 *
 * Pure: no DNS, no fetch. International host names are compared in their
 * ASCII form (the URL parser converts them), so `Müller.de` and
 * `xn--mller-kva.de` are one host.
 */

function canonicalSegment(segment: string): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    // a broken escape stays as it is, upper-cased below
    return segment.replace(/%[0-9a-f]{2}/gi, (escape) => escape.toUpperCase());
  }
  return encodeURIComponent(decoded);
}

/** The query encoded one way; `&`, `=` and `+` keep their meaning. */
function canonicalQuery(search: string): string {
  if (search === "") return "";
  return `?${search
    .slice(1)
    .split(/([&=+])/)
    .map((part) => (/^[&=+]$/.test(part) ? part : canonicalSegment(part)))
    .join("")}`;
}

/**
 * `host/path?query` without scheme, `www.`, default port, fragment and
 * trailing slashes, path and query percent-encoded one way. Null for anything
 * that is not an http or https address. `keepTrailingSlash` tells `/a/` from
 * `/a`, which a server may answer differently.
 */
export function comparableAddress(
  input: string,
  options: { keepTrailingSlash?: boolean } = {},
): string | null {
  const typed = (input ?? "").trim();
  if (typed === "") return null;
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed)
    ? typed
    : `https://${typed}`;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  // `mailto:a@b.c` is not a page of b.c.
  if (url.username !== "" || url.password !== "") return null;

  let host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (host.startsWith("www.") && host.slice(4).includes(".")) {
    host = host.slice(4);
  }
  if (host === "") return null;

  // The URL parser already drops the default port of the scheme.
  const port = url.port === "" ? "" : `:${url.port}`;
  const encoded = url.pathname.split("/").map(canonicalSegment).join("/");
  const path = options.keepTrailingSlash
    ? encoded
    : encoded.replace(/\/+$/, "");
  return `${host}${port}${path}${canonicalQuery(url.search)}`;
}
