import type * as gscConnectionRepo from "#server/repositories/gsc-connection.repo";
import type { RichResultIssue } from "~~/shared/types/inspection";
import { decryptToken, getOAuthClient } from "#server/utils/gsc-oauth";

/**
 * The two Search Console endpoints that carry what Google's own messages are
 * made of: URL Inspection (per page) and Sitemaps (per property). Both work
 * with the `webmasters.readonly` scope the connection already has.
 */

const INSPECT_URL =
  "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect";
const SITES_URL = "https://www.googleapis.com/webmasters/v3/sites";

/**
 * AUTH: reconnect needed. PERMISSION: the account may no longer read this
 * property (a 403 that is not a quota). QUOTA: stop for today. REQUEST: this
 * call failed.
 */
export type SearchConsoleErrorCode =
  "AUTH" | "PERMISSION" | "QUOTA" | "REQUEST";

export class SearchConsoleApiError extends Error {
  constructor(
    message: string,
    public readonly code: SearchConsoleErrorCode,
    public readonly status: number | null = null,
  ) {
    super(message);
    this.name = "SearchConsoleApiError";
  }
}

type RequestErrorShape = {
  code?: number | string;
  message?: string;
  response?: {
    status?: number;
    data?: {
      error?:
        | string
        | {
            code?: number;
            message?: string;
            status?: string;
            errors?: Array<{ reason?: string }>;
          };
    };
  };
};

const QUOTA_REASONS = new Set([
  "quotaExceeded",
  "rateLimitExceeded",
  "userRateLimitExceeded",
  "dailyLimitExceeded",
]);

export function classifySearchConsoleError(
  error: unknown,
): SearchConsoleApiError {
  if (error instanceof SearchConsoleApiError) return error;

  const err = (error ?? {}) as RequestErrorShape;
  const status = err.response?.status ?? (Number(err.code) || null);
  const body = err.response?.data?.error;
  const googleError = typeof body === "string" ? body : undefined;
  const detail = typeof body === "object" && body !== null ? body : undefined;
  const message =
    detail?.message || err.message || googleError || "Unknown error";

  if (googleError === "invalid_grant" || err.message === "invalid_grant") {
    return new SearchConsoleApiError(
      "Google authorization expired or was revoked. Reconnect Google Search Console.",
      "AUTH",
      status,
    );
  }
  if (status === 401) {
    return new SearchConsoleApiError(message, "AUTH", status);
  }
  const reason = detail?.errors?.[0]?.reason;
  if (
    status === 429 ||
    detail?.status === "RESOURCE_EXHAUSTED" ||
    (status === 403 && reason && QUOTA_REASONS.has(reason))
  ) {
    return new SearchConsoleApiError(message, "QUOTA", status);
  }
  if (status === 403) {
    return new SearchConsoleApiError(message, "PERMISSION", status);
  }
  return new SearchConsoleApiError(message, "REQUEST", status);
}

/* ── Normalization ─────────────────────────────────────────────────────── */

export type InspectionReading = {
  verdict: string | null;
  coverageState: string | null;
  indexingState: string | null;
  robotsTxtState: string | null;
  pageFetchState: string | null;
  googleCanonical: string | null;
  userCanonical: string | null;
  lastCrawlTime: Date | null;
  crawledAs: string | null;
  richResultsVerdict: string | null;
  /** `[]`: Google found none. `null`: the response had no such section. */
  richResultIssues: RichResultIssue[] | null;
};

type InspectResponse = {
  inspectionResult?: {
    indexStatusResult?: {
      verdict?: string;
      coverageState?: string;
      indexingState?: string;
      robotsTxtState?: string;
      pageFetchState?: string;
      googleCanonical?: string;
      userCanonical?: string;
      lastCrawlTime?: string;
      crawledAs?: string;
    };
    richResultsResult?: {
      verdict?: string;
      detectedItems?: Array<{
        richResultType?: string;
        items?: Array<{
          name?: string;
          issues?: Array<{ issueMessage?: string; severity?: string }>;
        }>;
      }>;
    };
  };
};

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value : null;

const date = (value: unknown): Date | null => {
  const raw = text(value);
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

/** Issues of every detected item, one entry per (type, severity, message), sorted. */
export function normalizeRichResultIssues(
  detectedItems: NonNullable<
    NonNullable<InspectResponse["inspectionResult"]>["richResultsResult"]
  >["detectedItems"],
): RichResultIssue[] {
  const unique = new Map<string, RichResultIssue>();
  for (const detected of detectedItems ?? []) {
    const type = text(detected.richResultType) ?? "Unbekannt";
    for (const item of detected.items ?? []) {
      for (const issue of item.issues ?? []) {
        const message = text(issue.issueMessage);
        if (!message) continue;
        const severity = issue.severity === "ERROR" ? "ERROR" : "WARNING";
        unique.set(`${type}\u0000${severity}\u0000${message}`, {
          type,
          severity,
          message,
        });
      }
    }
  }
  return [...unique.values()].sort(
    (a, b) =>
      a.type.localeCompare(b.type) ||
      a.severity.localeCompare(b.severity) ||
      a.message.localeCompare(b.message),
  );
}

export function normalizeInspection(body: unknown): InspectionReading {
  const result = (body as InspectResponse | null)?.inspectionResult;
  const index = result?.indexStatusResult;
  const rich = result?.richResultsResult;

  return {
    verdict: text(index?.verdict),
    coverageState: text(index?.coverageState),
    indexingState: text(index?.indexingState),
    robotsTxtState: text(index?.robotsTxtState),
    pageFetchState: text(index?.pageFetchState),
    googleCanonical: text(index?.googleCanonical),
    userCanonical: text(index?.userCanonical),
    lastCrawlTime: date(index?.lastCrawlTime),
    crawledAs: text(index?.crawledAs),
    richResultsVerdict: text(rich?.verdict),
    richResultIssues: rich
      ? normalizeRichResultIssues(rich.detectedItems)
      : null,
  };
}

export type SitemapReading = {
  path: string;
  lastSubmitted: Date | null;
  lastDownloaded: Date | null;
  isPending: boolean | null;
  isSitemapsIndex: boolean | null;
  errors: number;
  warnings: number;
  /** Sum over the content types; null when Google listed none. */
  submittedUrls: number | null;
};

type SitemapsResponse = {
  sitemap?: Array<{
    path?: string;
    lastSubmitted?: string;
    isPending?: boolean;
    isSitemapsIndex?: boolean;
    lastDownloaded?: string;
    warnings?: string | number;
    errors?: string | number;
    contents?: Array<{ submitted?: string | number }>;
  }>;
};

/** Google sends int64 counts as strings. */
function count(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : 0;
}

export function normalizeSitemaps(body: unknown): SitemapReading[] {
  const list = (body as SitemapsResponse | null)?.sitemap ?? [];
  const readings: SitemapReading[] = [];
  for (const entry of list) {
    const path = text(entry.path);
    if (!path) continue;
    readings.push({
      path,
      lastSubmitted: date(entry.lastSubmitted),
      lastDownloaded: date(entry.lastDownloaded),
      isPending: typeof entry.isPending === "boolean" ? entry.isPending : null,
      isSitemapsIndex:
        typeof entry.isSitemapsIndex === "boolean"
          ? entry.isSitemapsIndex
          : null,
      errors: count(entry.errors),
      warnings: count(entry.warnings),
      submittedUrls:
        entry.contents && entry.contents.length > 0
          ? entry.contents.reduce((sum, c) => sum + count(c.submitted), 0)
          : null,
    });
  }
  return readings;
}

/* ── Calls ─────────────────────────────────────────────────────────────── */

export type SearchConsoleClient = {
  inspectUrl(
    inspectionUrl: string,
    siteUrl: string,
  ): Promise<InspectionReading>;
  listSitemaps(siteUrl: string): Promise<SitemapReading[]>;
};

/** A client for one connection. Tokens are decrypted here and go nowhere else. */
export async function createSearchConsoleClient(
  connection: Pick<
    gscConnectionRepo.GscConnectionRow,
    "accessTokenEncrypted" | "refreshTokenEncrypted"
  >,
): Promise<SearchConsoleClient> {
  const oauthClient = await getOAuthClient();
  oauthClient.setCredentials({
    access_token: await decryptToken(connection.accessTokenEncrypted),
    refresh_token: await decryptToken(connection.refreshTokenEncrypted),
  });

  return {
    async inspectUrl(inspectionUrl, siteUrl) {
      try {
        const response = await oauthClient.request<InspectResponse>({
          method: "POST",
          url: INSPECT_URL,
          data: { inspectionUrl, siteUrl, languageCode: "en-US" },
        });
        return normalizeInspection(response.data);
      } catch (error) {
        throw classifySearchConsoleError(error);
      }
    },
    async listSitemaps(siteUrl) {
      try {
        const response = await oauthClient.request<SitemapsResponse>({
          url: `${SITES_URL}/${encodeURIComponent(siteUrl)}/sitemaps`,
        });
        return normalizeSitemaps(response.data);
      } catch (error) {
        throw classifySearchConsoleError(error);
      }
    },
  };
}
