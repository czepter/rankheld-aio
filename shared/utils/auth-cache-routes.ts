export const AUTH_PRIVATE_NO_STORE = "private, no-store";

const AUTHENTICATED_PAGE_PREFIXES = [
  "/dashboard",
  "/onboarding",
  "/account",
  "/project",
  "/team",
  "/admin",
  "/oauth-consent",
  "/verify-email-pending",
] as const;

const AUTHENTICATED_API_PREFIXES = [
  "/api/projects",
  "/api/account",
  "/api/admin",
  "/api/teams",
  "/api/user",
  "/api/auth",
  "/api/gsc",
  "/api/bing",
  "/api/analytics",
  "/api/dataforseo",
  "/api/mcp",
  "/api/dev",
  "/api/invitations/accept",
  "/api/oauth/authorize",
  "/api/oauth/client-info",
  "/api/oauth/consent",
  "/api/oauth/token",
  "/api/oauth/revoke",
] as const;

function cleanPathname(rawPath: string): string {
  const queryIdx = rawPath.indexOf("?");
  const hashIdx = rawPath.indexOf("#");
  const end =
    queryIdx === -1
      ? hashIdx === -1
        ? rawPath.length
        : hashIdx
      : hashIdx === -1
        ? queryIdx
        : Math.min(queryIdx, hashIdx);
  const path = rawPath.slice(0, end) || "/";
  return path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path;
}

export function stripLocalePrefix(rawPath: string): string {
  const path = cleanPathname(rawPath);
  if (path === "/en") return "/";
  if (path.startsWith("/en/")) return path.slice(3);
  return path;
}

function matchesPrefix(path: string, prefixes: readonly string[]): boolean {
  return prefixes.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

export function isAuthenticatedPagePath(rawPath: string): boolean {
  const path = stripLocalePrefix(rawPath);
  return matchesPrefix(path, AUTHENTICATED_PAGE_PREFIXES);
}

export function isAuthenticatedApiPath(rawPath: string): boolean {
  const path = cleanPathname(rawPath);
  return matchesPrefix(path, AUTHENTICATED_API_PREFIXES);
}

export function shouldSetPrivateNoStore(rawPath: string): boolean {
  return isAuthenticatedPagePath(rawPath) || isAuthenticatedApiPath(rawPath);
}
