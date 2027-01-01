import { useSessionCheck } from "~/composables/useSessionCheck";
import { AUTH_PRIVATE_NO_STORE } from "~~/shared/utils/auth-cache-routes";

// Requires an authenticated session. Redirects to /login otherwise.
export default defineNuxtRouteMiddleware(async (to) => {
  const event = useRequestEvent();
  if (event?.node?.res && !event.node.res.headersSent) {
    event.node.res.setHeader("cache-control", AUTH_PRIVATE_NO_STORE);
  }

  if (isVisualPrototypeMode(to.query)) return;

  const headers = import.meta.server
    ? (useRequestHeaders(["cookie"]) as Record<string, string>)
    : undefined;

  // A session that cannot be checked throws (error page); only a session that
  // is not there sends the person to /login.
  const loadSession = useSessionCheck();
  const data = await loadSession();

  const localePath = useLocalePath();

  if (!data?.session) {
    return navigateTo(
      `${localePath("/login")}?redirect=${encodeURIComponent(to.fullPath)}`,
    );
  }

  // Email-verification gate: a session can exist for an unverified user (soft
  // gate — distinct from Better Auth's hard `requireEmailVerification` block).
  // Hold continuation until the address is confirmed. The pending page does the
  // actual resend (once, throttled), so this middleware only redirects — it
  // never sends, avoiding the SSR+hydration double-fire.
  const pendingPath = localePath("/verify-email-pending");
  if (!data.user?.emailVerified) {
    if (to.path === pendingPath) return undefined;
    return navigateTo(pendingPath);
  }
  // Already verified but still parked on the pending page → move along.
  if (to.path === pendingPath) return navigateTo(localePath("/dashboard"));

  // First-run onboarding: send users with no projects to the wizard. Skip when
  // already heading there (avoids a redirect loop) — the wizard creates the
  // first project itself, after which this check no longer fires.
  const onboardingPath = localePath("/onboarding");
  if (to.path === onboardingPath) return;

  // Somebody who joined a team that has no property yet is not a newcomer to be
  // walked through creating one.
  const teamPath = localePath("/team");
  if (to.path === teamPath || to.path.startsWith(`${teamPath}/`)) return;

  const { count } = await $fetch<{ count: number }>("/api/projects/count", {
    headers,
  });
  if (count === 0) {
    return navigateTo(onboardingPath);
  }
});
