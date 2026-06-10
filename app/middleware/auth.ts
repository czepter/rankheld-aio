import { authClient } from "~/lib/auth-client";

// Requires an authenticated session. Redirects to /login otherwise.
export default defineNuxtRouteMiddleware(async (to) => {
  if (isVisualPrototypeMode(to.query)) return;

  const headers = import.meta.server
    ? (useRequestHeaders(["cookie"]) as Record<string, string>)
    : undefined;

  const { data } = await authClient.getSession({
    fetchOptions: headers ? { headers } : undefined,
  });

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
    // Carry the address in the query so the pending page can render and resend
    // without waiting on the client session to hydrate.
    return navigateTo({
      path: pendingPath,
      query: data.user?.email ? { email: data.user.email } : undefined,
    });
  }
  // Already verified but still parked on the pending page → move along.
  if (to.path === pendingPath) return navigateTo(localePath("/dashboard"));

  // First-run onboarding: send users with no projects to the wizard. Skip when
  // already heading there (avoids a redirect loop) — the wizard creates the
  // first project itself, after which this check no longer fires.
  const onboardingPath = localePath("/onboarding");
  if (to.path === onboardingPath) return;

  const { count } = await $fetch<{ count: number }>("/api/projects/count", {
    headers,
  });
  if (count === 0) {
    return navigateTo(onboardingPath);
  }
});
