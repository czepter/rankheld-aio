/**
 * Whether a client/SSR cookie should carry the `Secure` attribute.
 * True on HTTPS (direct or behind a TLS-terminating reverse proxy), false on
 * local HTTP development so `http://localhost:9999` keeps working.
 */
export function shouldUseSecureCookie(context?: {
  protocol?: string;
  forwardedProto?: string;
  betterAuthUrl?: string;
}): boolean {
  const forwarded = context?.forwardedProto
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  if (forwarded === "https") return true;
  if (context?.protocol === "https:") return true;
  if (context?.betterAuthUrl?.startsWith("https://")) return true;
  return false;
}

/**
 * Detect HTTPS in both browser and SSR contexts for `useCookie({ secure })`.
 */
export function detectSecureCookie(): boolean {
  if (typeof window !== "undefined" && window.location?.protocol) {
    return shouldUseSecureCookie({ protocol: window.location.protocol });
  }
  let protocol: string | undefined;
  let forwardedProto: string | undefined;
  let betterAuthUrl: string | undefined;
  try {
    const headers = useRequestHeaders(["x-forwarded-proto"]) as Record<
      string,
      string | undefined
    >;
    forwardedProto = headers["x-forwarded-proto"];
  } catch {
    /* Outside a request context. */
  }
  try {
    protocol = useRequestURL().protocol;
  } catch {
    /* Outside a request context. */
  }
  try {
    betterAuthUrl = useRuntimeConfig().public?.betterAuthUrl as
      string | undefined;
  } catch {
    /* Outside a runtime config context. */
  }
  return shouldUseSecureCookie({ protocol, forwardedProto, betterAuthUrl });
}
