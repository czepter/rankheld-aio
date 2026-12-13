/* Pure helpers of the research pages (domain, competitors, keyword gap). */

export type Range = { min?: number; max?: number };

/** What `$fetch` carries from the server's `data`. */
export function errorData(error: unknown): {
  status?: number;
  code?: string;
  data: Record<string, unknown>;
} {
  const failure = error as { statusCode?: number; data?: unknown } | undefined;
  const data =
    (failure?.data as { data?: Record<string, unknown> } | undefined)?.data ??
    {};
  return {
    status: failure?.statusCode,
    code: typeof data.code === "string" ? data.code : undefined,
    data,
  };
}

export const formatNumber = (
  value: number | null | undefined,
  locale: string,
  digits = 0,
) =>
  typeof value === "number"
    ? new Intl.NumberFormat(locale, {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      }).format(value)
    : "";

/** A keyword's click price is provider data in US dollars, not a spend amount. */
export const formatCpc = (value: number | null | undefined, locale: string) =>
  typeof value === "number"
    ? new Intl.NumberFormat(locale, {
        style: "currency",
        currency: "USD",
      }).format(value)
    : "";

export const formatDay = (iso: string, locale: string) =>
  new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(iso));

type Translate = (key: string, values?: Record<string, unknown>) => string;

/** "vor 5 Min.", "vor 3 Std.", "gestern", "08.12." */
export function relativeTime(
  iso: string,
  locale: string,
  t: Translate,
  now: Date = new Date(),
): string {
  const then = new Date(iso);
  const minutes = Math.max(
    0,
    Math.floor((now.getTime() - then.getTime()) / 60_000),
  );
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (minutes < 60) {
    return t("research.shared.minutesAgo", { n: Math.max(1, minutes) });
  }
  if (minutes < 24 * 60 && then.getDate() === now.getDate()) {
    return t("research.shared.hoursAgo", { n: Math.floor(minutes / 60) });
  }
  if (then.toDateString() === yesterday.toDateString()) {
    return t("research.shared.yesterday");
  }
  if (minutes < 24 * 60) {
    return t("research.shared.hoursAgo", { n: Math.floor(minutes / 60) });
  }
  return new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "2-digit",
  }).format(then);
}

/** The value part of a filter chip: "1–20", "ab 100", "bis 50", "Alle". */
export function rangeLabel(
  range: Range | undefined,
  locale: string,
  t: Translate,
  digits = 0,
): string {
  const show = (value: number) => formatNumber(value, locale, digits);
  const { min, max } = range ?? {};
  if (min !== undefined && max !== undefined) {
    return `${show(min)}–${show(max)}`;
  }
  if (min !== undefined) return t("research.shared.from", { value: show(min) });
  if (max !== undefined) return t("research.shared.to", { value: show(max) });
  return t("research.shared.all");
}

const numberOf = (value: unknown) => {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const parsed = Number(value.trim().replace(",", "."));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
};

/** A range from two inputs or two URL parameters; undefined when both empty. */
export function rangeOf(min: unknown, max: unknown): Range | undefined {
  const low = numberOf(min);
  const high = numberOf(max);
  if (low === undefined && high === undefined) return undefined;
  return {
    ...(low !== undefined && { min: low }),
    ...(high !== undefined && { max: high }),
  };
}

/** Terms of a comma or line separated field, without empties and repeats. */
export const termsOf = (raw: unknown): string[] =>
  typeof raw === "string"
    ? [
        ...new Set(
          raw
            .split(/[,\n]/)
            .map((term) => term.trim())
            .filter(Boolean),
        ),
      ]
    : [];

/** Page numbers to print: 1 2 3 … 20. `null` is the gap. */
export function pageList(page: number, pages: number): (number | null)[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const shown = new Set([1, pages]);
  const start = Math.min(Math.max(1, page - 1), pages - 2);
  for (let p = start; p <= start + 2; p += 1) shown.add(p);
  const sorted = [...shown].sort((a, b) => a - b);
  const list: (number | null)[] = [];
  let previous = 0;
  for (const p of sorted) {
    if (p - previous === 2) list.push(previous + 1);
    else if (p - previous > 2) list.push(null);
    list.push(p);
    previous = p;
  }
  return list;
}

export type Quote = {
  expectedUsd: number | null;
  maxUsd: number | null;
  units?: number;
  pricesAsOf?: string | null;
  blocked?: boolean;
};

/**
 * A cached answer costs nothing. Without visible amounts only the unit count
 * can say so, and the estimate still counts the call.
 */
export const freeWhenCached = <E extends Quote & { cached?: boolean }>(
  estimate: E,
): E => (estimate.cached ? { ...estimate, units: 0 } : estimate);

/** Two paid calls behind one button. */
export function addQuotes(a: Quote, b: Quote): Quote {
  const add = (x: number | null, y: number | null) =>
    x === null || y === null ? null : x + y;
  return {
    expectedUsd: add(a.expectedUsd, b.expectedUsd),
    maxUsd: add(a.maxUsd, b.maxUsd),
    units: (a.units ?? 0) + (b.units ?? 0),
    pricesAsOf: a.pricesAsOf ?? b.pricesAsOf,
    blocked: Boolean(a.blocked || b.blocked),
  };
}

export const isFreeQuote = (quote: Quote) =>
  quote.maxUsd === null ? quote.units === 0 : quote.maxUsd === 0;
