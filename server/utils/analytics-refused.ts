import { ServiceError } from "#server/services/errors";
import {
  localizedAppPath,
  type OAuthLocale,
} from "~~/shared/utils/oauth-locale";

/**
 * Where a browser goes when the consent is refused because this user may not
 * connect analytics (RANKH-111): a page, not a JSON error. Null for every
 * other error.
 */
export function analyticsRefusedPath(
  error: unknown,
  locale?: OAuthLocale,
): string | null {
  if (
    !(error instanceof ServiceError) ||
    error.data?.code !== "analytics_connect_disabled"
  ) {
    return null;
  }
  const cuid = encodeURIComponent(String(error.data.projectCuid));
  return localizedAppPath(
    `/project/${cuid}/settings/search-console?ga=disabled`,
    locale,
  );
}
