import type { LocationQuery } from "vue-router";

import { withOAuthLocale } from "~~/shared/utils/oauth-locale";

/**
 * The error codes Google's sign-in sends back to the callback, which passes
 * them on as `?gsc=`. Only these are read; any other value is ignored, so
 * nothing from the URL is ever shown as text.
 */
const SIGN_IN_EXPIRED = "sign_in_expired";

const GOOGLE_OAUTH_ERRORS = new Set([
  "access_denied",
  "account_selection_required",
  "consent_required",
  "interaction_required",
  "invalid_request",
  "invalid_scope",
  "login_required",
  "server_error",
  "temporarily_unavailable",
  "unauthorized_client",
  /* Not Google's: the app's own, for a sign-in that expired or was started in
     another browser or tab. */
  SIGN_IN_EXPIRED,
]);

/** The keys the callback adds to `/dashboard` after a failed sign-in. */
export const GSC_OAUTH_NOTICE_KEYS = [
  "gsc",
  "project",
  "onboarding",
  "returnTo",
] as const;

export type GscOauthNotice = {
  /** "Erneut verbinden": the project and where it goes, or null when no
      project can take it. */
  reconnect: { projectId: string; href: string } | null;
  /** The sign-in expired or ran in another tab, rather than being cancelled. */
  expired?: true;
};

function single(value: LocationQuery[string] | undefined): string | null {
  return typeof value === "string" ? value : null;
}

/**
 * Reads the dashboard's query after Google sent the user back without a
 * connection. The project comes from the URL only when it is one of the
 * user's own; otherwise the first property still waiting for Search Console
 * takes the retry.
 */
export function gscOauthNotice(
  query: LocationQuery,
  projects: ReadonlyArray<{ id: string; synced: boolean }>,
  /** The language the retry returns in. */
  locale: string,
): GscOauthNotice | null {
  const error = single(query.gsc);
  if (!error || !GOOGLE_OAUTH_ERRORS.has(error)) return null;
  const expired = error === SIGN_IN_EXPIRED ? { expired: true as const } : {};

  const named = single(query.project);
  const project =
    projects.find((candidate) => candidate.id === named) ??
    projects.find((candidate) => !candidate.synced);
  if (!project) return { reconnect: null, ...expired };

  /* The flags belong to the project the callback named, never to a fallback. */
  const own = project.id === named;
  const params = new URLSearchParams({ projectCuid: project.id });
  if (own && single(query.onboarding) === "1") params.set("onboarding", "1");
  if (own && single(query.returnTo) === "settings-syncs") {
    params.set("returnTo", "settings-syncs");
  }
  return {
    reconnect: {
      projectId: project.id,
      href: withOAuthLocale(
        `/api/gsc/oauth-start?${params.toString()}`,
        locale,
      ),
    },
    ...expired,
  };
}

/** The query without the notice's keys, for replacing the URL once read. */
export function withoutGscOauthNotice(query: LocationQuery): LocationQuery {
  const keys: ReadonlyArray<string> = GSC_OAUTH_NOTICE_KEYS;
  return Object.fromEntries(
    Object.entries(query).filter(([key]) => !keys.includes(key)),
  );
}

/**
 * Analytics and Bing send an expired sign-in without a readable project to
 * the dashboard as `?ga=` or `?bing=`. Only this one value is read there.
 */
export type ExpiredSignIn = "analytics" | "bing";

const EXPIRED_SIGN_IN_KEYS = { ga: "analytics", bing: "bing" } as const;

export function expiredSignIn(query: LocationQuery): ExpiredSignIn | null {
  for (const [key, kind] of Object.entries(EXPIRED_SIGN_IN_KEYS)) {
    if (single(query[key]) === "sign-in-expired") return kind;
  }
  return null;
}

/** The query without `ga` and `bing`, for replacing the URL once read. */
export function withoutExpiredSignIn(query: LocationQuery): LocationQuery {
  return Object.fromEntries(
    Object.entries(query).filter(([key]) => !(key in EXPIRED_SIGN_IN_KEYS)),
  );
}
