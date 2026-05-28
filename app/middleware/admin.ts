import { authClient } from "~/lib/auth-client";

// Requires an authenticated session with role === "admin".
export default defineNuxtRouteMiddleware(async (to) => {
  const headers = import.meta.server
    ? (useRequestHeaders(["cookie"]) as Record<string, string>)
    : undefined;

  const { data } = await authClient.getSession({
    fetchOptions: headers ? { headers } : undefined,
  });

  const locale = useLocalePath();

  if (!data?.session) {
    return navigateTo(
      `${locale("/login")}?redirect=${encodeURIComponent(to.fullPath)}`,
    );
  }

  const role = (data.user as { role?: string }).role;
  if (role !== "admin") {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      fatal: true,
    });
  }
});
