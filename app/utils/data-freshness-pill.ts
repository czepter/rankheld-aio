import { shiftIsoDay } from "./iso-day";

/** Search Console lags by two to four days; anything older is worth a look. */
export const GSC_FRESH_WITHIN_DAYS = 4;

export type DataFreshnessPill = { date: string; fresh: boolean };

/** What the header pill shows, or null when there is nothing to show. */
export function dataFreshnessPill(
  dataThrough: string | null,
  today: string,
  locale: string,
): DataFreshnessPill | null {
  if (!dataThrough) return null;

  const date = new Intl.DateTimeFormat(locale === "en" ? "en-US" : "de-DE", {
    day: locale === "en" ? "numeric" : "2-digit",
    month: locale === "en" ? "short" : "2-digit",
    timeZone: "UTC",
  }).format(new Date(`${dataThrough}T00:00:00Z`));

  return {
    date,
    fresh: dataThrough >= shiftIsoDay(today, -GSC_FRESH_WITHIN_DAYS),
  };
}
