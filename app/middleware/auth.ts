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

  if (!data?.session) {
    const locale = useLocalePath();
    return navigateTo(
      `${locale("/login")}?redirect=${encodeURIComponent(to.fullPath)}`,
    );
  }
});
