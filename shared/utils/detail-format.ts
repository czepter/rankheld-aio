/* Formatting and shared classes of the detail pages. Numbers and dates are
   German unless a locale is passed. Dates are pinned to a time zone, so the
   server and the browser print the same text and hydration finds no
   difference. */
import { localeDate, localeNumber, localeTag, percentSign } from "./locale-tag";
import { formatPositionDelta, type DeltaTranslate } from "./rh-delta";

const DISPLAY_TIME_ZONE = "Europe/Berlin";

const dayFormat = localeDate({
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "UTC",
});

const fullDayFormat = localeDate({
  dateStyle: "full",
  timeZone: "UTC",
});

const timestampDayFormat = localeDate({
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: DISPLAY_TIME_ZONE,
});

const dateTimeFormat = localeDate({
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: DISPLAY_TIME_ZONE,
});

const utcDay = (isoDay: string) => new Date(`${isoDay}T00:00:00.000Z`);

const printed = (
  format: (date: Date, locale: string) => string,
  date: Date,
  fallback: string,
  locale: string,
) => (Number.isNaN(date.getTime()) ? fallback : format(date, locale));

/** "29.11.2026" from a calendar day; anything else comes back unchanged. */
export const formatIsoDay = (isoDay: string, locale = "de") =>
  printed(dayFormat, utcDay(isoDay), isoDay, locale);

/** "Sonntag, 29. November 2026" */
export const formatFullDay = (isoDay: string, locale = "de") =>
  printed(fullDayFormat, utcDay(isoDay), isoDay, locale);

/** The day of a timestamp, "29.11.2026". */
export const formatTimestampDay = (value: string, locale = "de") =>
  printed(timestampDayFormat, new Date(value), value, locale);

const isoTimestampDayFormatter = new Intl.DateTimeFormat("en-CA", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: DISPLAY_TIME_ZONE,
});

/** The same day as `formatTimestampDay`, as "2026-11-29" for a date field. */
export const timestampIsoDay = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : isoTimestampDayFormatter.format(date);
};

/** "29.11.2026, 05:14" */
export const formatDateTime = (value: string, locale = "de") =>
  printed(dateTimeFormat, new Date(value), value, locale);

const integer = localeNumber({ maximumFractionDigits: 0 });
const oneDecimal = localeNumber({
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const upToOne = localeNumber({ maximumFractionDigits: 1 });
const upToTwo = localeNumber({ maximumFractionDigits: 2 });

export const formatCount = (value: number, locale = "de") =>
  integer(value, locale);

/** An average position, "7,1". */
export const formatAveragePosition = (
  value: number | null | undefined,
  locale = "de",
) => (typeof value === "number" ? oneDecimal(value, locale) : "—");

/** A percentage given as 0-100, without the sign: "5,2". */
export const formatPercentNumber = (value: number, locale = "de") =>
  upToTwo(value, locale);

/** A percentage given as 0-100, "5,2 %". */
export const formatPercentValue = (value: number, locale = "de") =>
  `${formatPercentNumber(value, locale)}${percentSign(locale)}`;

export const formatDecimal = (value: number, locale = "de") =>
  upToOne(value, locale);

/**
 * A rank change that is already signed for improvement (previous minus
 * current, positive = climbed), as the tracked-keyword payloads carry it.
 */
export function formatRankChange(
  t: DeltaTranslate,
  change: number | null,
  locale = "de",
) {
  if (change === null) return null;
  const text = formatPositionDelta(t, -change, locale);
  const noDecimal = localeTag(locale) === "de-DE" ? ",0 " : ".0 ";
  return Number.isInteger(change) ? text.replace(noDecimal, " ") : text;
}

/** The path of a URL, for the short mono rows. */
export function urlPath(url: string) {
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return url;
  }
}

/* Main column and the 340px fact rail. */
export const DETAIL_SPLIT_CLASS =
  "mt-10 grid grid-cols-[minmax(0,1fr)] gap-11 xl:grid-cols-[minmax(0,1fr)_340px]";

/* Uncarded table on the page surface: no header background, flush edges. */
export const DETAIL_TABLE_CLASS =
  "rh-table [&_th]:static [&_th]:bg-transparent [&_th:first-child]:pl-0 [&_td:first-child]:pl-0 [&_th:last-child]:pr-0 [&_td:last-child]:pr-0";

/* A wide table scrolls in here, never the page. `relative` keeps screen-reader
   text inside the scroll box. */
export const DETAIL_TABLE_SCROLL_CLASS = "relative w-full overflow-x-auto";
