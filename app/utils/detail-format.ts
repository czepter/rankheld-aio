/* Formatting and shared classes of the detail pages. German number and date
   format. Dates are pinned to a time zone, so the server and the browser print
   the same text and hydration finds no difference. */
import { formatPositionDelta, type DeltaTranslate } from "./rh-delta";

const DISPLAY_TIME_ZONE = "Europe/Berlin";

const dayFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "UTC",
});

const fullDayFormatter = new Intl.DateTimeFormat("de-DE", {
  dateStyle: "full",
  timeZone: "UTC",
});

const timestampDayFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: DISPLAY_TIME_ZONE,
});

const dateTimeFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: DISPLAY_TIME_ZONE,
});

const utcDay = (isoDay: string) => new Date(`${isoDay}T00:00:00.000Z`);

const printed = (
  formatter: Intl.DateTimeFormat,
  date: Date,
  fallback: string,
) => (Number.isNaN(date.getTime()) ? fallback : formatter.format(date));

/** "29.11.2026" from a calendar day; anything else comes back unchanged. */
export const formatIsoDay = (isoDay: string) =>
  printed(dayFormatter, utcDay(isoDay), isoDay);

/** "Sonntag, 29. November 2026" */
export const formatFullDay = (isoDay: string) =>
  printed(fullDayFormatter, utcDay(isoDay), isoDay);

/** The day of a timestamp, "29.11.2026". */
export const formatTimestampDay = (value: string) =>
  printed(timestampDayFormatter, new Date(value), value);

const isoTimestampDayFormatter = new Intl.DateTimeFormat("en-CA", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: DISPLAY_TIME_ZONE,
});

/** The same day as `formatTimestampDay`, as "2026-11-29" for a date field. */
export const timestampIsoDay = (value: string) =>
  printed(isoTimestampDayFormatter, new Date(value), value);

/** "29.11.2026, 05:14" */
export const formatDateTime = (value: string) =>
  printed(dateTimeFormatter, new Date(value), value);

const numberFormatter = (minimum: number, maximum: number) =>
  new Intl.NumberFormat("de-DE", {
    minimumFractionDigits: minimum,
    maximumFractionDigits: maximum,
  });

const integer = numberFormatter(0, 0);
const oneDecimal = numberFormatter(1, 1);
const upToOne = numberFormatter(0, 1);
const upToTwo = numberFormatter(0, 2);

export const formatCount = (value: number) => integer.format(value);

/** An average position, "7,1". */
export const formatAveragePosition = (value: number | null | undefined) =>
  typeof value === "number" ? oneDecimal.format(value) : "—";

/** A percentage given as 0-100, without the sign: "5,2". */
export const formatPercentNumber = (value: number) => upToTwo.format(value);

/** A percentage given as 0-100, "5,2 %". */
export const formatPercentValue = (value: number) =>
  `${formatPercentNumber(value)} %`;

export const formatDecimal = (value: number) => upToOne.format(value);

/**
 * A rank change that is already signed for improvement (previous minus
 * current, positive = climbed), as the tracked-keyword payloads carry it.
 */
export function formatRankChange(t: DeltaTranslate, change: number | null) {
  if (change === null) return null;
  const text = formatPositionDelta(t, -change);
  return Number.isInteger(change) ? text.replace(",0 ", " ") : text;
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
