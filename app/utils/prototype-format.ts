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
