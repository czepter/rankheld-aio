type BuildTrustedOriginsInput = {
  baseURL: string;
  serviceURL?: string;
  serviceFQDN?: string;
  extraOrigins?: string;
};

export function matchingLoopbackOrigin(origin: string): string | undefined {
  try {
    const url = new URL(origin);
    if (url.hostname === "localhost") {
      url.hostname = "127.0.0.1";
      return url.origin;
    }
    if (url.hostname === "127.0.0.1") {
      url.hostname = "localhost";
      return url.origin;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function buildTrustedOrigins({
  baseURL,
  serviceURL,
  serviceFQDN,
  extraOrigins,
}: BuildTrustedOriginsInput): string[] {
  const origins = [
    baseURL,
    matchingLoopbackOrigin(baseURL),
    serviceURL,
    serviceFQDN && `https://${serviceFQDN}`,
    ...(extraOrigins?.split(",") ?? []),
  ];

  return Array.from(
    new Set(
      origins
        .map((origin) => origin?.trim())
        .filter((origin): origin is string => !!origin),
    ),
  );
}
