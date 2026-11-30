/**
 * How a change reads on the new surfaces: the number stays neutral, only the
 * change line is coloured, and green always means better, also where a lower
 * value is the better one. German number format.
 */
export type DeltaTone = "better" | "worse" | "neutral";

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

const formatAbsolute = (value: number, minDigits: number, maxDigits: number) =>
  new Intl.NumberFormat("de-DE", {
    minimumFractionDigits: minDigits,
    maximumFractionDigits: maxDigits,
  }).format(Math.abs(value));

const signed = (
  delta: number | null,
  minDigits: number,
  maxDigits: number,
  suffix = "",
) => {
  if (!usable(delta)) return "—";
  const value = round(delta, maxDigits);
  if (value === 0) return "±0";
  return `${value > 0 ? "+" : MINUS}${formatAbsolute(value, minDigits, maxDigits)}${suffix}`;
};

/** "+12,4 %" */
export const formatPercentDelta = (delta: number | null) =>
  signed(delta, 1, 1, " %");

/** "+0,11 Punkte", for a difference between two percentages. */
export const formatPointDelta = (delta: number | null) =>
  signed(
    delta,
    0,
    2,
    Math.abs(round(delta ?? 0, 2)) === 1 ? " Punkt" : " Punkte",
  );

/** "+3" */
export const formatCountDelta = (delta: number | null) => signed(delta, 0, 0);

/**
 * "0,8 besser". The input is current minus previous average position, so a
 * negative value is an improvement and a sign would read backwards.
 */
export function formatPositionDelta(delta: number | null) {
  if (!usable(delta)) return "—";
  const value = round(delta, 1);
  if (value === 0) return "±0";
  return `${formatAbsolute(value, 1, 1)} ${value < 0 ? "besser" : "schlechter"}`;
}
