/** Extracts the lowercase registrable hostname (without leading `www.`) from a project root URL. */
export function projectDomain(rootUrl: string): string {
  try {
    return new URL(rootUrl).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return rootUrl
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .split("/")[0]!
      .toLowerCase();
  }
}
