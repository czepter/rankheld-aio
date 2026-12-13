/**
 * How a change reads on the new surfaces: the number stays neutral, only the
 * change line is coloured, and green always means better, also where a lower
 * value is the better one. German number format unless a locale is passed.
 */
import { localeTag, percentSign } from "./locale-tag";

export type DeltaTone = "better" | "worse" | "neutral";

/** The app's translator, for the changes that are written with words. */
export type DeltaTranslate = (
  key: string,
  named: Record<string, unknown>,
  plural?: number,
) => string;

export const DELTA_TONE_CLASS: Record<DeltaTone, string> = {
  better: "text-green",
  worse: "text-red",
  neutral: "text-fg-3",
};

const MINUS = "−";

const usable = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value);

const round = (value: number, digits: number) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

export function deltaTone(
  delta: number | null,
  options: { lowerIsBetter?: boolean; digits?: number } = {},
): DeltaTone {
  if (!usable(delta)) return "neutral";
  /* Judged at the precision it is printed with, so "±0" is never coloured. */
  const value = round(delta, options.digits ?? 2);
  if (value === 0) return "neutral";
  return value > 0 === !options.lowerIsBetter ? "better" : "worse";
}

const formatAbsolute = (
  value: number,
  minDigits: number,
  maxDigits: number,
  locale: string,
) =>
  new Intl.NumberFormat(localeTag(locale), {
    minimumFractionDigits: minDigits,
    maximumFractionDigits: maxDigits,
  }).format(Math.abs(value));

const signed = (
  delta: number | null,
  minDigits: number,
  maxDigits: number,
  locale: string,
  suffix = "",
) => {
  if (!usable(delta)) return "—";
  const value = round(delta, maxDigits);
  if (value === 0) return "±0";
  return `${value > 0 ? "+" : MINUS}${formatAbsolute(value, minDigits, maxDigits, locale)}${suffix}`;
};

/** "+12,4 %" */
export const formatPercentDelta = (delta: number | null, locale = "de") =>
  signed(delta, 1, 1, locale, percentSign(locale));

/** "+0,11", a point change where the unit is printed elsewhere. */
export const formatPointNumber = (delta: number | null, locale = "de") =>
  signed(delta, 0, 2, locale);

/** "+0,11 Punkte", for a difference between two percentages. */
export function formatPointDelta(
  t: DeltaTranslate,
  delta: number | null,
  locale = "de",
) {
  const text = signed(delta, 0, 2, locale);
  if (text === "—" || text === "±0") return text;
  /* The noun follows the printed number, not the unrounded one. */
  const printed = Math.abs(round(delta!, 2));
  return t("detail.delta.points", { value: text }, printed);
}

/** "+3" */
export const formatCountDelta = (delta: number | null, locale = "de") =>
  signed(delta, 0, 0, locale);

/**
 * "0,8 besser". The input is current minus previous average position, so a
 * negative value is an improvement and a sign would read backwards.
 */
export function formatPositionDelta(
  t: DeltaTranslate,
  delta: number | null,
  locale = "de",
) {
  if (!usable(delta)) return "—";
  const value = round(delta, 1);
  if (value === 0) return "±0";
  return t(value < 0 ? "detail.delta.better" : "detail.delta.worse", {
    value: formatAbsolute(value, 1, 1, locale),
  });
}
