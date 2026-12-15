/* Number and date text of the page comparison. What the app already prints
   (counts, seconds, bytes, dates) is reused from `detail-format` and
   `lighthouse`; this file adds only what the comparison needs on top. */
import { formatCount, formatDecimal } from "./detail-format";
import { formatSeconds } from "./lighthouse";
import { localeNumber, percentSign } from "./locale-tag";

export const DASH = "–";

type Translate = (key: string, named?: Record<string, unknown>) => string;

const twoDecimals = localeNumber({
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** "0,04" */
export const formatCls = (value: number, locale = "de") =>
  twoDecimals(value, locale);

/** "47 · Ø 4,9"; no review at all gives null, so the caller can say "keine". */
export function formatReviews(
  reviews: { count: number; ratingValue: number | null },
  locale = "de",
): string | null {
  if (reviews.count <= 0) return null;
  const count = formatCount(reviews.count, locale);
  return reviews.ratingValue === null
    ? count
    : `${count} · Ø ${formatDecimal(reviews.ratingValue, locale)}`;
}

/** "0 von 4" */
export const formatPaa = (
  paa: { matched: number; total: number },
  t: Translate,
) =>
  t("pageComparison.content.paaCount", {
    matched: paa.matched,
    total: paa.total,
  });

/** "19", or a dash for a page outside the stored list. */
export const formatRank = (rank: number | null | undefined) =>
  typeof rank === "number" ? String(rank) : DASH;

/** A share of 0 to 1 as "0,7 %". */
export const formatDensity = (density: number, locale = "de") =>
  `${formatDecimal(density * 100, locale)}${percentSign(locale)}`;

/** "410 ms" */
export const formatMs = (ms: number, locale = "de") =>
  `${formatCount(Math.round(ms), locale)} ms`;

/** The first byte is told in seconds, as the lab report does: "0,6 s". */
export const formatTtfb = (ms: number) => formatSeconds(ms / 1000);

/** The same formatter, with a dash where there is no value. */
export const orDash =
  <A extends unknown[]>(format: (value: number, ...rest: A) => string) =>
  (value: number | null | undefined, ...rest: A) =>
    typeof value === "number" ? format(value, ...rest) : DASH;
