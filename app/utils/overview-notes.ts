/**
 * Notes on the overview: the numbered marks in both charts and the "Letzte
 * Notizen" list share one numbering, so a number means the same everywhere.
 */
export type OverviewNote = {
  id: string;
  date: string;
  note: string;
  keywords: string[];
  pages: string[];
  kind: string;
  createdAt: string;
};

export type ChartRange = { startDate: string; endDate: string };

export type NoteMark = {
  date: string;
  number: number;
  /** The notes of that day, for the hover text. */
  label: string;
  /** Draws the mark without its number, where no numbering applies. */
  unnumbered?: boolean;
};

export const NOTE_TITLE_LENGTH = 80;
export const OVERVIEW_NOTE_COUNT = 5;

const contains = (range: ChartRange, date: string) =>
  date >= range.startDate && date <= range.endDate;

export function noteTitle(note: string) {
  const firstLine = note.trim().split(/\r?\n/)[0]!.trim();
  return firstLine.length > NOTE_TITLE_LENGTH
    ? `${firstLine.slice(0, NOTE_TITLE_LENGTH - 1).trimEnd()}…`
    : firstLine;
}

/**
 * One number per note day, oldest first, over every day that lies in one of
 * the charts' ranges. Two notes of the same day share a number.
 */
export function noteMarks(
  notes: readonly OverviewNote[],
  ranges: readonly ChartRange[],
): NoteMark[] {
  const byDate = new Map<string, string[]>();
  for (const note of [...notes].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  )) {
    if (!ranges.some((range) => contains(range, note.date))) continue;
    byDate.set(note.date, [
      ...(byDate.get(note.date) ?? []),
      noteTitle(note.note),
    ]);
  }

  return [...byDate.keys()].sort().map((date, index) => ({
    date,
    number: index + 1,
    label: byDate.get(date)!.join(" · "),
  }));
}

export const marksInRange = (marks: readonly NoteMark[], range: ChartRange) =>
  marks.filter((mark) => contains(range, mark.date));

const dayFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "UTC",
});

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

/** The newest notes. A mark is named only if the clicks chart shows it. */
export function latestNotes(
  notes: readonly OverviewNote[],
  marks: readonly NoteMark[],
  clicksRange: ChartRange,
) {
  const shown = new Map(
    marksInRange(marks, clicksRange).map((mark) => [mark.date, mark.number]),
  );

  return [...notes]
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt),
    )
    .slice(0, OVERVIEW_NOTE_COUNT)
    .map((note) => {
      const mark = shown.get(note.date);
      const targets =
        note.keywords.length + note.pages.length > 0
          ? `${plural(note.keywords.length, "Keyword", "Keywords")} · ${plural(note.pages.length, "Seite", "Seiten")}`
          : null;

      return {
        id: note.id,
        kind: note.kind,
        primary: `${dayFormatter.format(new Date(`${note.date}T00:00:00Z`))} · ${noteTitle(note.note)}`,
        secondary:
          [mark === undefined ? null : `Marke ${mark}`, targets]
            .filter(Boolean)
            .join(" · ") || undefined,
      };
    });
}
