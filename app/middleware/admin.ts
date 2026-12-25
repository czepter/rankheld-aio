import { useSessionCheck } from "~/composables/useSessionCheck";

// Requires an authenticated session with role === "admin".
export default defineNuxtRouteMiddleware(async (to) => {
  const data = await useSessionCheck()();

  const locale = useLocalePath();

  if (!data?.session) {
    return navigateTo(
      `${locale("/login")}?redirect=${encodeURIComponent(to.fullPath)}`,
    );
  }

  const role = data.user.role;
  if (role !== "admin") {
    throw createError({
      statusCode: 403,
      statusMessage: "Forbidden",
      fatal: true,
    });
  }
});
