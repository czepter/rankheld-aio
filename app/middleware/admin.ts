import { useSessionCheck } from "~/composables/useSessionCheck";
import { AUTH_PRIVATE_NO_STORE } from "~~/shared/utils/auth-cache-routes";

// Requires an authenticated session with role === "admin".
export default defineNuxtRouteMiddleware(async (to) => {
  const event = useRequestEvent();
  if (event?.node?.res && !event.node.res.headersSent) {
    event.node.res.setHeader("cache-control", AUTH_PRIVATE_NO_STORE);
  }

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
