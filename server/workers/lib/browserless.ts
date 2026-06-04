const DEFAULT_BROWSERLESS_URL = "https://api.browserless.io/v1";

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

function getBrowserlessUrl(): string {
  return trimTrailingSlash(
    process.env.BROWSERLESS_URL?.trim() || DEFAULT_BROWSERLESS_URL,
  );
}

function getBrowserlessToken(): string {
  return (
    process.env.BROWSERLESS_TOKEN?.trim() ||
    process.env.BROWSERLESS_API_KEY?.trim() ||
    ""
  );
}

export function isBrowserlessConfigured(): boolean {
  return getBrowserlessToken().length > 0;
}

export function getBrowserlessMissingConfigMessage(): string {
  return "BROWSERLESS_TOKEN or BROWSERLESS_API_KEY not configured";
}

export function createBrowserlessRequest(
  path: `/${string}`,
  query: Record<string, string> = {},
): { url: string; headers: Record<string, string> } {
  const url = new URL(`${getBrowserlessUrl()}${path}`);

  for (const [key, value] of Object.entries(query)) {
    url.searchParams.set(key, value);
  }

  const headers: Record<string, string> = {};

  if (process.env.BROWSERLESS_TOKEN?.trim()) {
    url.searchParams.set("token", process.env.BROWSERLESS_TOKEN.trim());
  } else if (process.env.BROWSERLESS_API_KEY?.trim()) {
    headers.Authorization = `Bearer ${process.env.BROWSERLESS_API_KEY.trim()}`;
  }

  return {
    url: url.toString(),
    headers,
  };
}
