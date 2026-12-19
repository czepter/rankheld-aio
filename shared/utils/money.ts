/* Money and units as the cost screens print them. Every amount from the API may
   be `null`: the owner may not see it, and the screen then shows units. */

/** Ignores float noise before rounding up. */
const EPSILON = 1e-9;

/* Cents from 0,10 $ on. Smaller prices keep the digits that tell them apart
   (0,042 $, 0,006 $, 0,0006 $). */
const digits = (value: number) => {
  const size = Math.abs(value);
  if (size === 0 || size >= 0.1) return 2;
  if (size >= 0.01) return 3;
  return size >= 0.001 ? 4 : 5;
};

const currency = (value: number, locale: string, maximum: number) =>
  new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: maximum,
  }).format(value);

/** `1,64 $` (de), `$1.64` (en); `null` when there is no amount to show. */
export function formatUsd(
  value: number | null | undefined,
  locale: string,
): string | null {
  if (value === null || value === undefined) return null;
  return currency(value, locale, digits(value));
}

/**
 * A ceiling ("höchstens"): rounded up, so it never reads lower than what may be
 * charged. Whole cents from one cent on.
 */
export function formatUsdMax(
  value: number | null | undefined,
  locale: string,
): string | null {
  if (value === null || value === undefined) return null;
  if (value < 0.01) return currency(value, locale, digits(value));
  return currency(Math.ceil(value * 100 - EPSILON) / 100, locale, 2);
}

/** `1.204`; `null` when there is no number. */
export function formatUnitCount(
  value: number | null | undefined,
  locale: string,
): string | null {
  if (value === null || value === undefined) return null;
  return new Intl.NumberFormat(locale).format(value);
}

/** A UTC day of the API (`2027-01-01`) as `01.01.2027`. */
export function formatUtcDay(day: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day.slice(0, 10)}T00:00:00Z`));
}
