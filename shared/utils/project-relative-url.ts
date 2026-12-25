export const displayUrl = (url: string) => url.replace(/^https?:\/\//i, "");

/** A property as its bare domain: no scheme or trailing slash. */
export const displayDomain = (rootUrl: string) =>
  rootUrl.replace(/^(sc-domain:|https?:\/\/)/i, "").replace(/\/+$/, "");

function parseUrlLike(value: string) {
  try {
    return new URL(value);
  } catch {
    try {
      return new URL(`https://${value}`);
    } catch {
      return null;
    }
  }
}

function normalizedDisplayHost(value: string) {
  return value.toLowerCase().replace(/^www\./, "");
}

export function displayProjectRelativeUrl(
  url: string,
  projectBaseDomain?: string | null,
) {
  if (!projectBaseDomain) return displayUrl(url);

  const parsedUrl = parseUrlLike(url);
  const parsedBaseDomain = parseUrlLike(projectBaseDomain);

  if (
    !parsedUrl ||
    !parsedBaseDomain ||
    normalizedDisplayHost(parsedUrl.host) !==
      normalizedDisplayHost(parsedBaseDomain.host)
  ) {
    return displayUrl(url);
  }

  return `${parsedUrl.pathname}${parsedUrl.search}${parsedUrl.hash}`;
}
