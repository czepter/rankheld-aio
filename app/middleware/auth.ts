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
