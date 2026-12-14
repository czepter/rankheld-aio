/* The measured months of a keyword's search volume and the twelve months that
   follow them. Only a year of history is stored, so a coming month is expected
   to repeat the same month of the year before: the season, not a trend. */

export type MeasuredMonth = {
  year: number;
  month: number;
  searchVolume: number | null;
};

export type OutlookMonth = {
  year: number;
  month: number;
  value: number | null;
  expected: boolean;
};

export type VolumeOutlook = {
  /** Measured months, then expected ones; oldest first. */
  months: OutlookMonth[];
  /** Sum of the next three months; null while one of them is unknown. */
  nextThree: number | null;
  /** The strongest coming month; null when no month stands out. */
  peak: OutlookMonth | null;
};

export function volumeOutlook(
  history: readonly MeasuredMonth[] | null | undefined,
): VolumeOutlook {
  const index = (entry: { year: number; month: number }) =>
    entry.year * 12 + entry.month - 1;
  const measured = [...(history ?? [])]
    .sort((a, b) => index(a) - index(b))
    .slice(-12);
  const last = measured.at(-1);
  if (!last) return { months: [], nextThree: null, peak: null };

  const byIndex = new Map(
    measured.map((entry) => [index(entry), entry.searchVolume]),
  );
  const expected: OutlookMonth[] = Array.from({ length: 12 }, (_, offset) => {
    const at = index(last) + offset + 1;
    return {
      year: Math.floor(at / 12),
      month: (at % 12) + 1,
      value: byIndex.get(at - 12) ?? null,
      expected: true,
    };
  });

  const soon = expected.slice(0, 3).map((entry) => entry.value);
  const known = expected.filter((entry) => entry.value !== null);
  const values = known.map((entry) => entry.value!);
  const top = Math.max(...values);

  return {
    months: [
      ...measured.map((entry) => ({
        year: entry.year,
        month: entry.month,
        value: entry.searchVolume,
        expected: false,
      })),
      ...expected,
    ],
    nextThree: soon.some((value) => value === null)
      ? null
      : soon.reduce<number>((sum, value) => sum + value!, 0),
    peak:
      values.length > 1 && top > Math.min(...values)
        ? known.find((entry) => entry.value === top)!
        : null,
  };
}

/** "Okt 2027" */
export function formatOutlookMonth(
  entry: { year: number; month: number },
  locale: string,
  { year = true } = {},
) {
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    ...(year ? { year: "numeric" as const } : {}),
    timeZone: "UTC",
  }).format(new Date(Date.UTC(entry.year, entry.month - 1, 1)));
}
