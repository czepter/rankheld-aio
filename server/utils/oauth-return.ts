import {
  localizedAppPath,
  type OAuthLocale,
} from "~~/shared/utils/oauth-locale";

/**
 * The absolute app URL an OAuth callback sends the browser to, in the
 * language the sign-in started in (RANKH-126). German has no prefix.
 */
export function oauthReturnUrl(
  path: string,
  locale: OAuthLocale | undefined,
): string {
  const baseUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:9999";
  return new URL(localizedAppPath(path, locale), baseUrl).toString();
}
