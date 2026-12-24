import type { DaySpan } from "~~/shared/utils/day-span";

/**
 * "Stand {date}", or the span when the counted values come from several days
 * (weekly and monthly keywords, RANKH-144); empty without a day.
 */
export function asOfLine(
  t: (key: string, named: Record<string, string>) => string,
  span: DaySpan | null,
  formatDay: (day: string) => string,
): string {
  if (!span) return "";
  return span.from === span.to
    ? t("serp.overview.movers.asOf", { date: formatDay(span.to) })
    : t("serp.overview.movers.asOfSpan", {
        from: formatDay(span.from),
        to: formatDay(span.to),
      });
}
