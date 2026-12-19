/*
 * View-model helpers for the Bing figures on the Search Performance pages:
 * what the weekly period reads like, how an answer is to be used, the KPI
 * figures, crawl tiles and bars, issue labels and the submission quota. Pure;
 * texts come from i18n keys or a `t` the caller passes.
 */

import type {
  BingCrawlSummary,
  BingExcludedReason,
  BingRead,
  BingWeeks,
} from "~~/shared/types/bing";
import type { DecodedBingIssue } from "~~/shared/utils/bing-issues";
import { localeDate, localeNumber, localeTag } from "./locale-tag";

const DASH = "—";

/* ---------------------------------------------------------------- answers */

export type BingReadOutcome =
  | { usable: false; reason: "not-connected" | BingExcludedReason }
  | { usable: true; reason: null; reauth: boolean };

/**
 * How a Bing answer is to be used. `usable: false` means the Bing columns stay
 * hidden (and for a filter, say why); `reauth` asks for the reconnect banner
 * while the stored data is still shown.
 */
export function bingReadOutcome<T>(
  answer: BingRead<T> | null | undefined,
): BingReadOutcome {
  if (!answer || !answer.connected) {
    return { usable: false, reason: "not-connected" };
  }
  if (answer.bingExcludedReason) {
    return { usable: false, reason: answer.bingExcludedReason };
  }
  return { usable: true, reason: null, reauth: answer.reauthRequired };
}

/* ------------------------------------------------------------------ weeks */

const dayMonth = localeDate({
  day: "numeric",
  month: "numeric",
  timeZone: "UTC",
});
const dayMonthLong = localeDate({
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

const isoDay = (value: string) => new Date(`${value}T00:00:00Z`);

/** "12.10." in German, "12 Oct" in English; null when the period holds no week. */
export function bingWeeksRange(
  weeks: BingWeeks,
  locale = "de",
): { from: string; to: string } | null {
  if (!weeks.from || !weeks.to) return null;
  const format = localeTag(locale) === "de-DE" ? dayMonth : dayMonthLong;
  const text = (value: string) => {
    const formatted = format(isoDay(value), locale);
    return localeTag(locale) === "de-DE" && !formatted.endsWith(".")
      ? `${formatted}.`
      : formatted;
  };
  return { from: text(weeks.from), to: text(weeks.to) };
}

/**
 * `none`: the period holds no whole Bing week, so the weekly lists stay empty
 * and the page says Bing reports them weekly.
 */
export const bingWeeksState = (weeks: BingWeeks): "ok" | "none" =>
  weeks.from && weeks.to ? "ok" : "none";

/* ------------------------------------------------------------------- KPIs */

const count = localeNumber({ maximumFractionDigits: 0 });
const oneDecimal = localeNumber({
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const signed = localeNumber({
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});

export const formatBingCount = (value: number | null, locale = "de") =>
  value === null ? DASH : count(value, locale);

export const formatBingPosition = (value: number | null, locale = "de") =>
  value === null ? DASH : oneDecimal(value, locale);

/** A fraction as "2,0" (the unit sits beside it). */
export const formatBingCtr = (value: number | null, locale = "de") =>
  value === null ? DASH : oneDecimal(value * 100, locale);

export type BingDelta = { text: string; tone: "better" | "worse" | "neutral" };

const toneOf = (value: number): BingDelta["tone"] =>
  value > 0 ? "better" : value < 0 ? "worse" : "neutral";

/** "+8 %" for clicks and impressions. */
export function bingPercentDelta(
  value: number | null,
  locale = "de",
): BingDelta | null {
  if (value === null) return null;
  if (value === 0) return { text: "±0 %", tone: "neutral" };
  const sign = value > 0 ? "+" : "";
  return { text: `${sign}${count(value, locale)} %`, tone: toneOf(value) };
}

/** "−0,1" in points (CTR) or places (position; positive is better). */
export function bingPointDelta(
  value: number | null,
  locale = "de",
): BingDelta | null {
  if (value === null) return null;
  if (value === 0) return { text: "±0", tone: "neutral" };
  return { text: signed(value, locale), tone: toneOf(value) };
}

/** The crawl tiles: pages crawled, in index, crawl errors, links in total. */
export function bingCrawlTiles(
  crawl: BingCrawlSummary | null,
  linkTotal: number | null,
  locale = "de",
) {
  return [
    {
      key: "crawledPages",
      value: formatBingCount(crawl?.crawledPages ?? null, locale),
    },
    { key: "inIndex", value: formatBingCount(crawl?.inIndex ?? null, locale) },
    {
      key: "crawlErrors",
      value: formatBingCount(crawl?.crawlErrors ?? null, locale),
    },
    {
      key: "inLinks",
      value: formatBingCount(linkTotal ?? crawl?.inLinks ?? null, locale),
    },
  ] as const;
}

/* ------------------------------------------------------------------ crawl */

export type StatusCodeKey =
  "code2xx" | "code301" | "code302" | "code4xx" | "code5xx" | "other";

/** The answer codes of the newest crawl day as bar segments; empty ones left out. */
export function crawlStatusSegments(
  crawl: BingCrawlSummary | null,
): { key: StatusCodeKey; value: number; i18nKey: string }[] {
  if (!crawl) return [];
  const rows: [StatusCodeKey, number | null][] = [
    ["code2xx", crawl.code2xx],
    ["code301", crawl.code301],
    ["code302", crawl.code302],
    ["code4xx", crawl.code4xx],
    ["code5xx", crawl.code5xx],
    ["other", crawl.allOtherCodes],
  ];
  return rows
    .filter((row): row is [StatusCodeKey, number] => (row[1] ?? 0) > 0)
    .map(([key, value]) => ({
      key,
      value,
      i18nKey: `bing.crawl.statusCodes.${key}`,
    }));
}

/** The i18n key of a decoded crawl issue. */
export const bingIssueLabelKey = (issue: DecodedBingIssue) =>
  `bing.crawl.issueFlags.${issue.key}`;

/** "unbekannt (64)": an unmapped bit shows its number, nothing is guessed. */
export function bingIssueLabel(
  issue: DecodedBingIssue,
  t: (key: string) => string,
) {
  const label = t(bingIssueLabelKey(issue));
  return issue.key === "unknown" ? `${label} (${issue.bit})` : label;
}

/* ------------------------------------------------------------------ quota */

/** What `/bing/quota` answers. */
export type BingQuotaAnswer = {
  remaining: number | null;
  limit: number | null;
  monthlyRemaining: number | null;
  submittedToday: number;
  resetsAt: string;
  canSubmit: boolean;
};

export type BingQuotaView = {
  remaining: string;
  /** "von 10.000", or null when Bing gave no limit. */
  limit: { count: string } | null;
  /** Share used, 0 to 1, for a meter; null without a limit. */
  used: number | null;
  canSubmit: boolean;
  exhausted: boolean;
};

export function bingQuotaView(
  quota: BingQuotaAnswer | null,
  locale = "de",
): BingQuotaView {
  if (!quota) {
    return {
      remaining: DASH,
      limit: null,
      used: null,
      canSubmit: false,
      exhausted: false,
    };
  }
  const used =
    quota.limit && quota.remaining !== null
      ? Math.min(Math.max(1 - quota.remaining / quota.limit, 0), 1)
      : null;
  return {
    remaining: formatBingCount(quota.remaining, locale),
    limit: quota.limit === null ? null : { count: count(quota.limit, locale) },
    used,
    canSubmit: quota.canSubmit,
    exhausted: quota.remaining !== null && quota.remaining <= 0,
  };
}
