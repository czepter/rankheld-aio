import { requireProjectAccess } from "#server/services/projects/access";
import { createOAuthState, getOAuthClient } from "#server/utils/gsc-oauth";
import { assertProjectHasNoGscAccount } from "#server/services/gsc/sync-overview";
import type { OAuthLocale } from "~~/shared/utils/oauth-locale";

/**
 * Moved from server/api/gsc/oauth-start.get.ts (sub-project 5,
 * workers-onto-service-layer). Same logic, same order of checks:
 * ownership/existence (404) before "already connected" (409, via
 * assertProjectHasNoGscAccount), before building the OAuth URL. Do not
 * change the token lifecycle here — this only generates the initial
 * authorization URL, it never touches a token value.
 */
export async function startGscOauth(
  userId: string,
  projectCuid: string,
  options: {
    onboarding: boolean;
    returnTo?: "settings-syncs";
    /** Asks Google to show its account chooser even when one is signed in. */
    selectAccount?: boolean;
    /** The language the callback returns in. */
    locale?: OAuthLocale;
    /** The value of the browser's sign-in cookie, carried in the state. */
    nonce?: string;
  },
): Promise<string> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "google.connect",
  );
  await assertProjectHasNoGscAccount(project.id, {
    allowExisting: options.returnTo === "settings-syncs",
  });

  const client = await getOAuthClient();
  const state = createOAuthState(projectCuid, {
    onboarding: options.onboarding,
    returnTo: options.returnTo,
    locale: options.locale,
    nonce: options.nonce,
  });

  return client.generateAuthUrl({
    access_type: "offline",
    prompt: options.selectAccount ? "select_account consent" : "consent",
    state,
    scope: [
      "https://www.googleapis.com/auth/webmasters.readonly",
      "https://www.googleapis.com/auth/userinfo.email",
    ],
  });
}
