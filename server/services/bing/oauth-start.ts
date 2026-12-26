import { requireProjectAccess } from "#server/services/projects/access";
import {
  createBingOAuthState,
  getBingRedirectUri,
  type BingReturnTo,
} from "#server/utils/bing-oauth";

import type { OAuthLocale } from "~~/shared/utils/oauth-locale";

import { assertBingConfigured } from "./config";
import { assertProjectHasNoBingSite } from "./connections";
import { pruneAbandonedBingConnections } from "./prune";

export const BING_AUTHORIZE_URL =
  "https://www.bing.com/webmasters/OAuth/authorize";
/** Read and write: URL submission writes. */
export const BING_OAUTH_SCOPE = "webmaster.manage";

/**
 * The URL of Bing's consent screen. Check order: ownership (404), then the
 * instance setup (503), then "already connected" (409). It never touches a
 * token.
 */
export async function startBingOauth(
  userId: string,
  projectCuid: string,
  options: {
    returnTo?: BingReturnTo;
    locale?: OAuthLocale;
    /** The value of the browser's sign-in cookie, carried in the state. */
    nonce?: string;
  } = {},
): Promise<string> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "google.connect",
  );
  assertBingConfigured();
  await assertProjectHasNoBingSite(project.id, {
    allowExisting: options.returnTo === "settings-bing",
  });

  // Consents the user started earlier and never bound to a project.
  await pruneAbandonedBingConnections(userId);

  const params = new URLSearchParams({
    client_id: process.env.BING_CLIENT_ID!,
    response_type: "code",
    redirect_uri: getBingRedirectUri(),
    scope: BING_OAUTH_SCOPE,
    state: createBingOAuthState(projectCuid, {
      returnTo: options.returnTo,
      locale: options.locale,
      nonce: options.nonce,
    }),
  });
  return `${BING_AUTHORIZE_URL}?${params.toString()}`;
}
