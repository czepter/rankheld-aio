const germanIntegerFormatter = new Intl.NumberFormat("de-DE", {
  maximumFractionDigits: 0,
});

const germanCompactFormatter = new Intl.NumberFormat("de-DE", {
  maximumFractionDigits: 1,
});

const germanPercentFormatter = new Intl.NumberFormat("de-DE", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 2,
});

const germanPositionFormatter = new Intl.NumberFormat("de-DE", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

export const formatInt = (value: number) =>
  germanIntegerFormatter.format(value);

export const formatCompact = (value: number) =>
  germanCompactFormatter.format(value);

export const formatPct = (value: number) =>
  `${germanPercentFormatter.format(value)} %`;

export const formatPosition = (value: number) =>
  germanPositionFormatter.format(value);

export const formatOptionalPosition = (value: number | null | undefined) =>
  typeof value === "number" ? formatPosition(value) : "—";

export const displayUrl = (url: string) => url.replace(/^https?:\/\//i, "");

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
