import { authClient } from "~/lib/auth-client";
import { isAuthenticatedPagePath } from "~~/shared/utils/auth-cache-routes";

export type BfcacheGuardDeps = {
  getPathname: () => string;
  getFullPath: () => string;
  isProtectedRoute: () => boolean;
  setDocumentVisibility: (visibility: string) => void;
  getSession: () => Promise<{
    data?: { session?: unknown } | null;
    error?: { status?: number } | null;
  }>;
  clearData: () => void;
  replaceLocation: (url: string) => void;
  reloadPage: () => void;
};

function loginRedirectUrl(pathname: string, fullPath: string): string {
  const prefix = pathname === "/en" || pathname.startsWith("/en/") ? "/en" : "";
  return `${prefix}/login?redirect=${encodeURIComponent(fullPath)}`;
}

/**
 * Handles Back/Forward Cache (`pageshow` with `persisted === true`) restoration
 * on authenticated pages: hides the restored DOM immediately, revalidates the
 * session over the network with `cache: "no-store"`, and redirects to `/login`
 * when signed out so no authenticated content can ever remain visible.
 */
export function createBfcacheGuard(deps: BfcacheGuardDeps) {
  return async (event: { persisted?: boolean }) => {
    if (!event.persisted) return;
    const pathname = deps.getPathname();
    if (!deps.isProtectedRoute() && !isAuthenticatedPagePath(pathname)) return;

    deps.setDocumentVisibility("hidden");
    try {
      const answer = await deps.getSession();
      if (answer.error && answer.error.status !== 401) {
        deps.reloadPage();
        return;
      }
      if (!answer.data?.session) {
        deps.clearData();
        deps.replaceLocation(loginRedirectUrl(pathname, deps.getFullPath()));
        return;
      }
      deps.setDocumentVisibility("");
    } catch {
      deps.reloadPage();
    }
  };
}

export default defineNuxtPlugin(() => {
  const router = useRouter();

  const onPageShow = createBfcacheGuard({
    getPathname: () => window.location.pathname,
    getFullPath: () =>
      `${window.location.pathname}${window.location.search}${window.location.hash}`,
    isProtectedRoute: () => {
      const middleware = router.currentRoute.value.meta.middleware;
      if (typeof middleware === "string") {
        return middleware === "auth" || middleware === "admin";
      }
      if (Array.isArray(middleware)) {
        return middleware.includes("auth") || middleware.includes("admin");
      }
      return false;
    },
    setDocumentVisibility: (visibility) => {
      document.documentElement.style.visibility = visibility;
    },
    getSession: () =>
      authClient.getSession({ fetchOptions: { cache: "no-store" } }),
    clearData: () => {
      clearNuxtData();
    },
    replaceLocation: (url) => {
      window.location.replace(url);
    },
    reloadPage: () => {
      window.location.reload();
    },
  });

  window.addEventListener("pageshow", onPageShow);
});
