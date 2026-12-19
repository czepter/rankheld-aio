import { z } from "zod";

import { BING_CRAWL_ISSUES_MAX_PER_DAY } from "./limits";
import { bingLocalDay } from "./dates";
import { BingClientError } from "./errors";
import type {
  BingCrawlDailyRow,
  BingCrawlIssueRaw,
  BingCrawlIssueRow,
  BingCrawlStatRaw,
  BingLinkCountRow,
  BingLinkCountsPage,
  BingMapResult,
  BingPageStatRaw,
  BingPageWeeklyRow,
  BingQueryStatRaw,
  BingQueryWeeklyRow,
  BingQuotaRaw,
  BingSiteRaw,
  BingTokenResponse,
  BingTrafficRaw,
  BingTrafficRow,
  BingUrlLinksPage,
} from "./types";

/**
 * Two halves. The zod schemas check what Bing sent (tolerant: keys are matched
 * case-insensitively, extra fields and `__type` are ignored, numbers may be
 * strings) and throw `BingClientError("SCHEMA")` on a mismatch, with the method
 * name only. The mappers turn raw rows into table rows, drop the ones they
 * cannot use and count them.
 */

function lowerKeys(value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key.toLowerCase(), entry]),
  );
}

const object = <T extends z.ZodRawShape>(shape: T) =>
  z.preprocess(lowerKeys, z.object(shape).passthrough());

const numeric = z.preprocess(
  (value) =>
    typeof value === "string" && value.trim() !== "" ? Number(value) : value,
  z.number().finite(),
);
const count = numeric.nullish().transform((value) => value ?? 0);
const nullableNumber = numeric.nullish().transform((value) => value ?? null);
const text = z.string();
const optionalText = z
  .string()
  .nullish()
  .transform((value) => value ?? null);
const boolish = z
  .union([z.boolean(), z.string(), z.number()])
  .nullish()
  .transform((value) => value === true || value === "true" || value === 1);

const sitesSchema = z.array(
  object({ url: text, isverified: boolish }).transform((row) => ({
    siteUrl: row.url,
    verified: row.isverified,
  })),
);

const trafficSchema = z.array(
  object({ date: text, clicks: count, impressions: count }),
);

const queryStatSchema = z.array(
  object({
    query: text,
    date: text,
    clicks: count,
    impressions: count,
    avgclickposition: nullableNumber,
    avgimpressionposition: nullableNumber,
  }).transform((row): BingQueryStatRaw => ({
    query: row.query,
    date: row.date,
    clicks: row.clicks,
    impressions: row.impressions,
    avgClickPosition: row.avgclickposition,
    avgImpressionPosition: row.avgimpressionposition,
  })),
);

/** `GetPageStats` puts the page URL in `Query`; `Page` and `Url` are accepted. */
const pageStatSchema = z.array(
  object({
    query: optionalText,
    page: optionalText,
    url: optionalText,
    date: text,
    clicks: count,
    impressions: count,
    avgclickposition: nullableNumber,
    avgimpressionposition: nullableNumber,
  }).transform((row, ctx): BingPageStatRaw => {
    const page = row.query ?? row.page ?? row.url;
    if (page === null) {
      ctx.addIssue({ code: "custom", message: "missing page" });
      return z.NEVER;
    }
    return {
      page,
      date: row.date,
      clicks: row.clicks,
      impressions: row.impressions,
      avgClickPosition: row.avgclickposition,
      avgImpressionPosition: row.avgimpressionposition,
    };
  }),
);

const crawlStatSchema = z.array(
  object({
    date: text,
    crawledpages: nullableNumber,
    crawlerrors: nullableNumber,
    inindex: nullableNumber,
    inlinks: nullableNumber,
    code2xx: nullableNumber,
    code301: nullableNumber,
    code302: nullableNumber,
    code4xx: nullableNumber,
    code5xx: nullableNumber,
    allothercodes: nullableNumber,
    blockedbyrobotstxt: nullableNumber,
    containsmalware: nullableNumber,
  }).transform((row): BingCrawlStatRaw => ({
    date: row.date,
    crawledPages: row.crawledpages,
    crawlErrors: row.crawlerrors,
    inIndex: row.inindex,
    inLinks: row.inlinks,
    code2xx: row.code2xx,
    code301: row.code301,
    code302: row.code302,
    code4xx: row.code4xx,
    code5xx: row.code5xx,
    allOtherCodes: row.allothercodes,
    blockedByRobotsTxt: row.blockedbyrobotstxt,
    containsMalware: row.containsmalware,
  })),
);

const crawlIssueSchema = z.array(
  object({
    url: text,
    httpcode: nullableNumber,
    issues: nullableNumber,
    inlinks: nullableNumber,
  }).transform((row): BingCrawlIssueRaw => ({
    url: row.url,
    httpCode: row.httpcode,
    issues: row.issues,
    inLinks: row.inlinks,
  })),
);

const linkCountsSchema = object({
  links: z.array(object({ url: text, count })).nullish(),
  totalpages: count,
}).transform((page): BingLinkCountsPage => ({
  links: (page.links ?? []).map((link) => ({
    url: link.url as string,
    count: link.count as number,
  })),
  totalPages: page.totalpages as number,
}));

const urlLinksSchema = object({
  details: z.array(object({ url: text, anchortext: optionalText })).nullish(),
  totalpages: count,
}).transform((page): BingUrlLinksPage => ({
  details: (page.details ?? []).map((detail) => ({
    url: detail.url as string,
    anchorText: (detail.anchortext as string | null) ?? null,
  })),
  totalPages: page.totalpages as number,
}));

const quotaSchema = object({
  dailyquota: nullableNumber,
  monthlyquota: nullableNumber,
}).transform((quota): BingQuotaRaw => ({
  dailyQuota: quota.dailyquota as number | null,
  monthlyQuota: quota.monthlyquota as number | null,
}));

const tokenSchema = object({
  access_token: text.min(1),
  refresh_token: optionalText,
  expires_in: numeric.nullish(),
  scope: optionalText,
});

function check<S extends z.ZodType>(
  schema: S,
  value: unknown,
  method: string,
): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw new BingClientError("SCHEMA", method);
  return result.data;
}

/** A missing or null list is an empty one: Bing sends `null` for no rows. */
function list(value: unknown): unknown {
  return value ?? [];
}

export const parseUserSites = (d: unknown): BingSiteRaw[] =>
  check(sitesSchema, list(d), "GetUserSites") as BingSiteRaw[];

export const parseTrafficStats = (d: unknown): BingTrafficRaw[] =>
  check(trafficSchema, list(d), "GetRankAndTrafficStats") as BingTrafficRaw[];

export const parseQueryStats = (d: unknown): BingQueryStatRaw[] =>
  check(queryStatSchema, list(d), "GetQueryStats");

export const parsePageStats = (d: unknown): BingPageStatRaw[] =>
  check(pageStatSchema, list(d), "GetPageStats");

export const parseCrawlStats = (d: unknown): BingCrawlStatRaw[] =>
  check(crawlStatSchema, list(d), "GetCrawlStats");

export const parseCrawlIssues = (d: unknown): BingCrawlIssueRaw[] =>
  check(crawlIssueSchema, list(d), "GetCrawlIssues");

export const parseLinkCounts = (d: unknown): BingLinkCountsPage =>
  check(linkCountsSchema, d ?? {}, "GetLinkCounts");

export const parseUrlLinks = (d: unknown): BingUrlLinksPage =>
  check(urlLinksSchema, d ?? {}, "GetUrlLinks");

export const parseQuota = (d: unknown): BingQuotaRaw =>
  check(quotaSchema, d ?? {}, "GetUrlSubmissionQuota");

/** The token endpoint's answer. Fails with SCHEMA when there is no access token. */
export function parseTokenResponse(body: unknown): BingTokenResponse {
  const parsed = check(tokenSchema, body, "token");
  const expires = parsed.expires_in as number | null | undefined;
  return {
    accessToken: parsed.access_token as string,
    refreshToken: (parsed.refresh_token as string | null) || null,
    // The docs show 3599; without a number assume an hour is not safe, so a
    // short default makes the next call refresh early.
    expiresInSeconds: expires && expires > 0 ? Math.floor(expires) : 600,
    scope: (parsed.scope as string | null) || null,
  };
}

// ---------------------------------------------------------------- mappers

function wholeCount(value: number): number {
  return Math.max(0, Math.round(value));
}

function nullableCount(value: number | null): number | null {
  return value === null ? null : wholeCount(value);
}

/** Keeps the last row per key: when Bing repeats one, the later wins. */
function dedupe<T>(rows: T[], keyOf: (row: T) => string): T[] {
  const byKey = new Map<string, T>();
  for (const row of rows) byKey.set(keyOf(row), row);
  return [...byKey.values()];
}

export function mapTrafficRows(
  raw: BingTrafficRaw[],
): BingMapResult<BingTrafficRow> {
  const rows: BingTrafficRow[] = [];
  let skipped = 0;
  for (const item of raw) {
    const date = bingLocalDay(item.date);
    if (!date) {
      skipped += 1;
      continue;
    }
    rows.push({
      date,
      clicks: wholeCount(item.clicks),
      impressions: wholeCount(item.impressions),
    });
  }
  return { rows: dedupe(rows, (row) => row.date), skipped };
}

/**
 * Positions are stored as Bing sent them. `avgClickPosition` is 0 on a row
 * without clicks; readers must average it over rows with clicks only.
 */
export function mapQueryRows(
  raw: BingQueryStatRaw[],
): BingMapResult<BingQueryWeeklyRow> {
  const rows: BingQueryWeeklyRow[] = [];
  let skipped = 0;
  for (const item of raw) {
    const periodDate = bingLocalDay(item.date);
    const query = item.query.trim();
    if (!periodDate || query === "") {
      skipped += 1;
      continue;
    }
    rows.push({
      periodDate,
      query,
      clicks: wholeCount(item.clicks),
      impressions: wholeCount(item.impressions),
      avgClickPosition: item.avgClickPosition,
      avgImpressionPosition: item.avgImpressionPosition,
    });
  }
  return {
    rows: dedupe(rows, (row) => `${row.periodDate}\u0000${row.query}`),
    skipped,
  };
}

export function mapPageRows(
  raw: BingPageStatRaw[],
): BingMapResult<BingPageWeeklyRow> {
  const rows: BingPageWeeklyRow[] = [];
  let skipped = 0;
  for (const item of raw) {
    const periodDate = bingLocalDay(item.date);
    const pageUrl = item.page.trim();
    if (!periodDate || pageUrl === "") {
      skipped += 1;
      continue;
    }
    rows.push({
      periodDate,
      pageUrl,
      clicks: wholeCount(item.clicks),
      impressions: wholeCount(item.impressions),
      avgClickPosition: item.avgClickPosition,
      avgImpressionPosition: item.avgImpressionPosition,
    });
  }
  return {
    rows: dedupe(rows, (row) => `${row.periodDate}\u0000${row.pageUrl}`),
    skipped,
  };
}

export function mapCrawlRows(
  raw: BingCrawlStatRaw[],
): BingMapResult<BingCrawlDailyRow> {
  const rows: BingCrawlDailyRow[] = [];
  let skipped = 0;
  for (const item of raw) {
    const date = bingLocalDay(item.date);
    if (!date) {
      skipped += 1;
      continue;
    }
    rows.push({
      date,
      crawledPages: nullableCount(item.crawledPages),
      crawlErrors: nullableCount(item.crawlErrors),
      inIndex: nullableCount(item.inIndex),
      inLinks: nullableCount(item.inLinks),
      code2xx: nullableCount(item.code2xx),
      code301: nullableCount(item.code301),
      code302: nullableCount(item.code302),
      code4xx: nullableCount(item.code4xx),
      code5xx: nullableCount(item.code5xx),
      allOtherCodes: nullableCount(item.allOtherCodes),
      blockedByRobotsTxt: nullableCount(item.blockedByRobotsTxt),
      containsMalware: nullableCount(item.containsMalware),
    });
  }
  return { rows: dedupe(rows, (row) => row.date), skipped };
}

/**
 * The issue list is a snapshot: every row is stamped with the day it was
 * captured. Rows beyond the per-day cap are counted as skipped.
 */
export function mapIssueRows(
  raw: BingCrawlIssueRaw[],
  capturedOn: string,
  cap: number = BING_CRAWL_ISSUES_MAX_PER_DAY,
): BingMapResult<BingCrawlIssueRow> {
  const rows: BingCrawlIssueRow[] = [];
  let skipped = 0;
  for (const item of raw) {
    const url = item.url.trim();
    if (url === "") {
      skipped += 1;
      continue;
    }
    rows.push({
      capturedOn,
      url,
      httpCode: wholeCount(item.httpCode ?? 0),
      issuesFlags: wholeCount(item.issues ?? 0),
      inLinks: wholeCount(item.inLinks ?? 0),
    });
  }
  const unique = dedupe(rows, (row) => row.url);
  const dropped = unique.length - Math.min(unique.length, cap);
  return {
    rows: unique.slice(0, cap),
    skipped: skipped + dropped,
  };
}

export function mapLinkRows(
  pages: BingLinkCountsPage[],
  capturedOn: string,
): BingMapResult<BingLinkCountRow> {
  const rows: BingLinkCountRow[] = [];
  let skipped = 0;
  for (const page of pages) {
    for (const link of page.links) {
      const pageUrl = link.url.trim();
      if (pageUrl === "") {
        skipped += 1;
        continue;
      }
      rows.push({ capturedOn, pageUrl, linkCount: wholeCount(link.count) });
    }
  }
  return { rows: dedupe(rows, (row) => row.pageUrl), skipped };
}
