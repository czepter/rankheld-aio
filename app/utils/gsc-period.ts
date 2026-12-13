/* The period control of the Search Console pages: 7 days, 28 days, 3 or 12 months. */
import { shiftIsoDay, toIsoDay } from "./iso-day";
import { getProjectPerformancePeriodDateRange } from "./project-performance-filters";

export const GSC_PERIODS = ["7d", "28d", "3m", "12m"] as const;
export type GscPeriod = (typeof GSC_PERIODS)[number];

export type IsoRange = { startDate: string; endDate: string };

export function gscPeriodRange(
  period: GscPeriod,
  today: Date = new Date(),
): IsoRange {
  if (period === "3m" || period === "12m") {
    const range = getProjectPerformancePeriodDateRange(period, today);
    return { startDate: range.start, endDate: range.end };
  }
  const endDate = toIsoDay(today);
  return {
    startDate: shiftIsoDay(endDate, period === "7d" ? -6 : -27),
    endDate,
  };
}

/** The period a range stands for, or "" for a range picked some other way. */
export function activeGscPeriod(
  range: IsoRange,
  today: Date = new Date(),
): GscPeriod | "" {
  return (
    GSC_PERIODS.find((period) => {
      const candidate = gscPeriodRange(period, today);
      return (
        candidate.startDate === range.startDate &&
        candidate.endDate === range.endDate
      );
    }) ?? ""
  );
}

const locales = { de: "de-DE", en: "en-GB" } as const;

const format = (
  isoDay: string,
  locale: string,
  options: Intl.DateTimeFormatOptions,
) =>
  new Intl.DateTimeFormat(locales[locale as "de" | "en"] ?? locales.de, {
    ...options,
    timeZone: "UTC",
  }).format(new Date(`${isoDay}T00:00:00Z`));

/** "9. Dez. 2026" */
export const dayWithYear = (isoDay: string, locale: string) =>
  format(isoDay, locale, { day: "numeric", month: "short", year: "numeric" });

/** "12. Nov. – 9. Dez. 2026"; across a year boundary both ends carry theirs. */
export function periodText(range: IsoRange, locale: string) {
  const from =
    range.startDate.slice(0, 4) === range.endDate.slice(0, 4)
      ? format(range.startDate, locale, { day: "numeric", month: "short" })
      : dayWithYear(range.startDate, locale);
  return `${from} – ${dayWithYear(range.endDate, locale)}`;
}

/** "10. Dez., 06:52", in German time like the rest of the app. */
export function stampText(isoTimestamp: string, locale: string) {
  return new Intl.DateTimeFormat(locales[locale as "de" | "en"] ?? locales.de, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Berlin",
  }).format(new Date(isoTimestamp));
}
