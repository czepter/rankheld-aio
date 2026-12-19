/*
 * View-model helpers of the Bing-only pages (Crawl & Index, URL-Einreichung,
 * Backlinks): the crawl strip with its changes, the issue history, page paths
 * and the reading of a submission. Pure; texts come from i18n keys.
 */

import type {
  BingCrawlData,
  BingCrawlSummary,
  BingLinkCountRow,
} from "~~/shared/types/bing";
import { shiftIsoDay } from "./iso-day";
import { formatBingCount } from "./bing-section";
import { localeNumber } from "~~/shared/utils/locale-tag";
import type { SectionKpi } from "./section-state";

type Tone = SectionKpi["tone"];

const oneDecimal = localeNumber({
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});
const whole = localeNumber({
  maximumFractionDigits: 0,
  signDisplay: "exceptZero",
});

/** "+2 %" or "+0,6 %"; null when either side is missing. */
function percentChange(
  from: number | null | undefined,
  to: number | null | undefined,
  locale: string,
): { text: string; tone: Tone } | null {
  if (from === null || from === undefined || !(from > 0)) return null;
  if (to === null || to === undefined) return null;
  const value = Math.round(((to - from) / from) * 1000) / 10;
  if (value === 0) return { text: "±0 %", tone: "neutral" };
  const text = Math.abs(value) < 10 ? oneDecimal : whole;
  return {
    text: `${text(value, locale)} %`,
    tone: value > 0 ? "better" : "worse",
  };
}

/** "+11" or "−2". `lowerIsBetter` turns the tone around (errors, blocked). */
function countChange(
  from: number | null | undefined,
  to: number | null | undefined,
  locale: string,
  lowerIsBetter: boolean,
): { text: string; tone: Tone } | null {
  if (from === null || from === undefined) return null;
  if (to === null || to === undefined) return null;
  const value = to - from;
  if (value === 0) return { text: "±0", tone: "neutral" };
  const good = lowerIsBetter ? value < 0 : value > 0;
  return { text: whole(value, locale), tone: good ? "better" : "worse" };
}

const firstOf = <T>(rows: T[]) => rows[0] ?? null;

/**
 * The strip of the Crawl & Index page. A change compares the newest day with
 * the first day of the chosen period, so it is missing while the period holds
 * one day only.
 */
export function crawlStrip(
  data: BingCrawlData,
  label: (key: string) => string,
  locale = "de",
): SectionKpi[] {
  const latest = data.latest;
  const first: BingCrawlSummary | null =
    data.series.length > 1 ? firstOf(data.series) : null;
  const last: BingCrawlSummary | null = first ? latest : null;
  const linkSeries = data.links.series;
  const linkFirst = linkSeries.length > 1 ? firstOf(linkSeries) : null;
  const linkLast = linkFirst ? linkSeries[linkSeries.length - 1]! : null;

  const cell = (
    key: string,
    value: number | null,
    change: { text: string; tone: Tone } | null,
  ): SectionKpi => ({
    key,
    label: label(key),
    value: formatBingCount(value, locale),
    change: change?.text ?? null,
    tone: change?.tone ?? "neutral",
  });

  return [
    cell(
      "crawledPages",
      latest?.crawledPages ?? null,
      percentChange(first?.crawledPages, last?.crawledPages, locale),
    ),
    cell(
      "inIndex",
      latest?.inIndex ?? null,
      percentChange(first?.inIndex, last?.inIndex, locale),
    ),
    cell(
      "crawlErrors",
      latest?.crawlErrors ?? null,
      countChange(first?.crawlErrors, last?.crawlErrors, locale, true),
    ),
    cell(
      "blocked",
      latest?.blockedByRobotsTxt ?? null,
      countChange(
        first?.blockedByRobotsTxt,
        last?.blockedByRobotsTxt,
        locale,
        true,
      ),
    ),
    cell(
      "inLinks",
      data.links.total ?? latest?.inLinks ?? null,
      countChange(linkFirst?.total, linkLast?.total, locale, false),
    ),
  ];
}

/** Pages with issues one week before `capturedOn`, when the history has it. */
export function issuesLastWeek(
  history: BingCrawlData["issues"]["history"],
  capturedOn: string | null,
): number | null {
  if (!capturedOn) return null;
  const day = shiftIsoDay(capturedOn, -7);
  return history.find((entry) => entry.capturedOn === day)?.count ?? null;
}

/** "/preise?stand=2024" for an address on the site; anything else stays whole. */
export function bingPagePath(url: string): string {
  try {
    const parsed = new URL(url);
    const path = `${parsed.pathname}${parsed.search}`;
    return path === "" ? "/" : path;
  } catch {
    return url;
  }
}

/** The strongest linked page of a snapshot, rows being sorted by link count. */
export function strongestPage(
  rows: BingLinkCountRow[],
): { path: string; count: number } | null {
  const top = rows[0];
  return top ? { path: bingPagePath(top.url), count: top.linkCount } : null;
}

/** Change of the link total or the page count between the last two snapshots. */
export function snapshotChange(
  series: { capturedOn: string; total: number; pages: number }[],
  field: "total" | "pages",
  locale = "de",
): { text: string; tone: Tone } | null {
  if (series.length < 2) return null;
  const previous = series[series.length - 2]!;
  const latest = series[series.length - 1]!;
  return countChange(previous[field], latest[field], locale, false);
}

/* ------------------------------------------------------------ submission */

export type SkippedReason =
  "other_host" | "duplicate" | "invalid_url" | "batch_limit";

const SKIPPED_KEYS: Record<SkippedReason, string> = {
  other_host: "bing.submit.skipped.otherHost",
  duplicate: "bing.submit.skipped.duplicate",
  invalid_url: "bing.submit.skipped.invalid",
  batch_limit: "bing.submit.skipped.batchLimit",
};

/** The skipped URLs counted per reason, in a fixed order; unknown reasons are dropped. */
export function skippedByReason(
  skipped: { url: string; reason: string }[],
): { reason: SkippedReason; i18nKey: string; count: number }[] {
  return (Object.keys(SKIPPED_KEYS) as SkippedReason[])
    .map((reason) => ({
      reason,
      i18nKey: SKIPPED_KEYS[reason],
      count: skipped.filter((item) => item.reason === reason).length,
    }))
    .filter((row) => row.count > 0);
}

/** The non-empty lines of the textarea, trimmed. */
export const submitLines = (text: string) =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");

/** The i18n key of what went wrong with a submission, by its error code. */
export function submitErrorKey(
  status: number | null,
  code: string | null,
): string {
  if (code === "bing_quota_exceeded") return "bing.submit.errors.quotaExceeded";
  if (code === "bing_permission_denied") return "bing.submit.errors.noWrite";
  if (code === "bing_no_valid_urls") return "bing.submit.errors.noValidUrls";
  if (code === "bing_reauth_required") return "bing.submit.errors.reauth";
  if (status === 429) return "bing.submit.errors.rateLimited";
  return "bing.submit.errors.failed";
}

/** Status and code of a failed `$fetch`, wherever the client put them. */
export function submitFailure(error: unknown): {
  status: number | null;
  code: string | null;
} {
  const failed = error as
    | {
        statusCode?: number;
        statusMessage?: string;
        data?: { statusCode?: number; statusMessage?: string };
      }
    | null
    | undefined;
  return {
    status: failed?.statusCode ?? failed?.data?.statusCode ?? null,
    code: failed?.data?.statusMessage ?? failed?.statusMessage ?? null,
  };
}

export type SubmissionTone = "ok" | "warn" | "bad";

export const submissionTone = (result: string): SubmissionTone =>
  result === "sent" ? "ok" : result === "quota_exceeded" ? "warn" : "bad";
