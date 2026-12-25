import type { DeltaTone, DeltaTranslate } from "~~/shared/utils/rh-delta";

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

/** The note's first line, uncut: for lists that clip it with CSS. */
export const noteFirstLine = (note: string) =>
  note.trim().split(/\r?\n/)[0]!.trim();

/** The lines after the first, on one line. */
export const noteBody = (note: string) =>
  note.trim().split(/\r?\n/).slice(1).join(" ").trim();

export function noteTitle(note: string) {
  const firstLine = noteFirstLine(note);
  return firstLine.length > NOTE_TITLE_LENGTH
    ? `${firstLine.slice(0, NOTE_TITLE_LENGTH - 1).trimEnd()}…`
    : firstLine;
}

/**
 * One number per note day: the rank of the day among the distinct days of all
 * the notes, oldest first, so a note keeps its number on every page. Two notes
 * of the same day share a number. Only days inside one of the charts' ranges
 * are returned, because only those are drawn.
 */
export function noteMarks(
  notes: readonly OverviewNote[],
  ranges: readonly ChartRange[],
): NoteMark[] {
  const rank = new Map(
    [...new Set(notes.map((note) => note.date))]
      .sort()
      .map((date, index) => [date, index + 1] as const),
  );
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

  return [...byDate.keys()].sort().map((date) => ({
    date,
    number: rank.get(date)!,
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

/** What a note did to the property's clicks, as the notes page shows it. */
export type NoteEffect = { value: string; tone: DeltaTone };

/**
 * The newest notes. A mark is named only if the clicks chart shows it. The
 * date keeps its German format (RANKH-146).
 */
export function latestNotes(
  t: DeltaTranslate,
  notes: readonly OverviewNote[],
  marks: readonly NoteMark[],
  clicksRange: ChartRange,
  effects: ReadonlyMap<string, NoteEffect> = new Map(),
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
      const effect = effects.get(note.id);

      return {
        id: note.id,
        kind: note.kind,
        primary: `${dayFormatter.format(new Date(`${note.date}T00:00:00Z`))} · ${noteFirstLine(note.note)}`,
        secondary:
          [
            mark === undefined
              ? null
              : t("detail.notes.mark", { number: mark }),
            noteBody(note.note),
          ]
            .filter(Boolean)
            .join(" · ") || undefined,
        value: effect?.value ?? "—",
        tone: effect?.tone ?? ("neutral" as DeltaTone),
      };
    });
}
