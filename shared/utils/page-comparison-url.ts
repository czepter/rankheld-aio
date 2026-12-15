const TRACKING_PARAMS = new Set(["gclid", "fbclid", "msclkid"]);

const isTracking = (name: string) =>
  name.startsWith("utm_") || TRACKING_PARAMS.has(name);

export function normalizeComparisonUrl(input: string): string | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  url.hash = "";
  const kept = [...url.searchParams.entries()].filter(
    ([name]) => !isTracking(name.toLowerCase()),
  );
  kept.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  url.search = "";
  for (const [name, value] of kept) url.searchParams.append(name, value);
  return url.href;
}

export function comparisonHost(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function hostVariants(url: string): string[] {
  const host = comparisonHost(url);
  return host ? [host, `www.${host}`] : [];
}

export function isSameOrSubdomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

function comparable(url: string): string | null {
  const normalized = normalizeComparisonUrl(url);
  if (normalized === null) return null;
  const parsed = new URL(normalized);
  const path =
    parsed.pathname.length > 1
      ? parsed.pathname.replace(/\/+$/, "")
      : parsed.pathname;
  return `${parsed.protocol}//${comparisonHost(normalized)}${parsed.port ? `:${parsed.port}` : ""}${path}${parsed.search}`;
}

export function sameUrl(a: string, b: string): boolean {
  const left = comparable(a);
  return left !== null && left === comparable(b);
}
