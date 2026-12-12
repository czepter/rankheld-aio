import type {
  AnalyticsHosting,
  AnalyticsTokenProviderId,
} from "~~/shared/utils/analytics-sources";

import { AnalyticsClientError } from "./errors";
import { analyticsSource } from "./registry";

function notAllowed(): AnalyticsClientError {
  return new AnalyticsClientError(
    "This address is not allowed",
    "BASE_URL_NOT_ALLOWED",
  );
}

/**
 * The stored form of a typed address: https, lower-case host, no trailing
 * slash, query, fragment or API path. Null means the source's hosted service.
 * Whether the host is a public one is checked by `safeFetch` on every request,
 * before anything is sent to it.
 */
export function normalizeAnalyticsBaseUrl(
  provider: AnalyticsTokenProviderId,
  hosting: AnalyticsHosting,
  input: string | null | undefined,
): string | null {
  const access = analyticsSource(provider).tokenAccess!;
  if (hosting === "cloud" && access.cloudBaseUrl) return null;

  const typed = input?.trim() ?? "";
  if (!typed) throw notAllowed();
  const withScheme = typed.includes("://") ? typed : `https://${typed}`;
  if (!URL.canParse(withScheme)) throw notAllowed();
  const url = new URL(withScheme);
  if (url.protocol !== "https:" || url.username || url.password) {
    throw notAllowed();
  }
  if (access.cloudHosts.includes(url.hostname)) return null;

  let path = url.pathname.replace(/\/+$/, "");
  for (const suffix of access.pathSuffixes) {
    if (path.toLowerCase().endsWith(suffix)) {
      path = path.slice(0, -suffix.length).replace(/\/+$/, "");
    }
  }
  return `${url.origin}${path}`;
}

/** The address requests of a connection go to. */
export function analyticsApiBase(
  provider: AnalyticsTokenProviderId,
  baseUrl: string | null,
): string {
  const base = baseUrl ?? analyticsSource(provider).tokenAccess!.cloudBaseUrl;
  if (!base) throw notAllowed();
  return base;
}
