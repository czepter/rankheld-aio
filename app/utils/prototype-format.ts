/* Numbers of the lists. German format unless a locale is passed. */
import { localeNumber, percentSign } from "~~/shared/utils/locale-tag";

const integer = localeNumber({ maximumFractionDigits: 0 });
const upToOne = localeNumber({ maximumFractionDigits: 1 });
const percent = localeNumber({
  minimumFractionDigits: 1,
  maximumFractionDigits: 2,
});
const oneDecimal = localeNumber({
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

export const formatInt = (value: number, locale = "de") =>
  integer(value, locale);

export const formatCompact = (value: number, locale = "de") =>
  upToOne(value, locale);

export const formatPct = (value: number, locale = "de") =>
  `${percent(value, locale)}${percentSign(locale)}`;

export const formatPosition = (value: number, locale = "de") =>
  oneDecimal(value, locale);

export const formatOptionalPosition = (
  value: number | null | undefined,
  locale = "de",
) => (typeof value === "number" ? formatPosition(value, locale) : "—");

export {
  displayDomain,
  displayProjectRelativeUrl,
  displayUrl,
} from "~~/shared/utils/project-relative-url";

export const formatTrendChange = (change: number | null, locale = "de") => {
  if (change === null) return "—";

  const formattedChange = upToOne(change, locale);
  if (change > 0) return `↑ +${formattedChange}`;
  if (change < 0) return `↓ ${formattedChange}`;
  return "0";
};

/**
 * Same explicitly-signed number as formatTrendChange, but
 * without the ↑/↓ prefix. Everywhere else in this UI those arrows mean
 * "improved"/"worsened" for a metric with a direction; a bare arithmetic
 * difference (e.g. GSC avg. position minus exact SERP rank, labelled
 * "Differenz") doesn't carry that meaning and shouldn't borrow the glyph.
 */
export const formatSignedNumber = (value: number | null, locale = "de") => {
  if (value === null) return "—";

  const formatted = upToOne(value, locale);
  if (value > 0) return `+${formatted}`;
  return formatted;
};

export type MetricTone = "default" | "success" | "danger" | "warning";

const signedDeltaSign = (change: string | number | undefined) => {
  if (typeof change === "number") {
    return change > 0 ? 1 : change < 0 ? -1 : 0;
  }

  const trimmed = change?.trim();
  if (!trimmed) return 0;
  if (trimmed.startsWith("+")) return 1;
  if (trimmed.startsWith("-")) return -1;

  return 0;
};

export const metricChangeTone = (
  change: string | number | undefined,
  options: { lowerIsBetter?: boolean } = {},
): MetricTone => {
  const sign = signedDeltaSign(change);
  if (sign === 0) return "default";

  const isPositive = options.lowerIsBetter ? sign < 0 : sign > 0;
  return isPositive ? "success" : "danger";
};

export const mostExtremeTrendItems = <
  T extends { change?: number | null | undefined },
>(
  rows: readonly T[],
  limit: number,
) =>
  [...rows]
    .filter(
      (row): row is T & { change: number } => typeof row.change === "number",
    )
    .filter((row) => row.change !== 0)
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
    .slice(0, limit);
