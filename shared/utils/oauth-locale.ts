/**
 * The language a Google or Bing sign-in returns in (RANKH-126). The app sends
 * the language the user works in as `locale` to every `oauth-start` route; the
 * server keeps it in the signed state and puts the matching prefix in front of
 * every path the callback sends the browser to. German is the default locale
 * and has no prefix.
 */

export const OAUTH_LOCALES = ["de", "en"] as const;
export type OAuthLocale = (typeof OAUTH_LOCALES)[number];

/** Only "de" and "en"; anything else, including a missing value, is undefined. */
export function parseOAuthLocale(value: unknown): OAuthLocale | undefined {
  return value === "de" || value === "en" ? value : undefined;
}

/**
 * The app path in the given language. The prefix is chosen from a fixed list,
 * never copied from the input, and the path must already be app-relative.
 */
export function localizedAppPath(
  path: string,
  locale: OAuthLocale | undefined,
): string {
  if (!path.startsWith("/") || path.startsWith("//")) {
    throw new Error("Expected an app-relative path");
  }
  return locale === "en" ? `/en${path}` : path;
}

/**
 * An absolute link into the app, for mails: the base URL plus the path in the
 * given language (RANKH-149, RANKH-151). Pass the language the mail is sent in.
 */
export function appLink(
  baseUrl: string,
  path: string,
  locale: OAuthLocale,
): string {
  return `${baseUrl.replace(/\/+$/, "")}${localizedAppPath(path, locale)}`;
}

/** An `oauth-start` href with the user's current language appended. */
export function withOAuthLocale(href: string, locale: string): string {
  const safe = parseOAuthLocale(locale);
  if (!safe) return href;
  return `${href}${href.includes("?") ? "&" : "?"}locale=${safe}`;
}
