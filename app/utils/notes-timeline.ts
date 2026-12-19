/* The rows, the right-hand column and the drawer of the Notizen page. */
import { deltaTone, type DeltaTone } from "~~/shared/utils/rh-delta";

export type NoteStatus = "rankt" | "teilweise" | "kein Ranking";

export type NoteTarget = {
  value: string;
  status: NoteStatus;
  position: number | null;
  /** In places, positive is better. */
  positionDelta: number | null;
  clicksDeltaPercent: number | null;
};

/** Property clicks of the 14 days before and after a note. */
export type ClicksWindow = {
  status:
    | "complete"
    | "partial"
    | "pending"
    | "incomplete"
    | "no-data"
    | "no-property";
  before: number | null;
  after: number | null;
  deltaPercent: number | null;
  beforeDaysWithData: number;
  afterDaysWithData: number;
  /** Stored days after the note that will not change any more. */
  afterFinalDays: number;
  /** D−14..D+14; null is a day without data. Empty if there is none. */
  daily: Array<{ date: string; clicks: number | null }>;
};

/** One entry of GET annotations/timeline. */
export type TimelineNote = {
  id: string;
  date: string;
  note: string;
  keywords: string[];
  pages: string[];
  kind: string;
  clicksWindow: ClicksWindow;
  targetSummary: { keywordCount: number; pageCount: number; label: string };
  summary: {
    status: NoteStatus;
    averagePosition: number | null;
    positionDelta: number | null;
    isPartial: boolean;
  };
  keywordDetails: NoteTarget[];
  pageDetails: NoteTarget[];
};

export type NoteTimeline = {
  annotations: TimelineNote[];
  summary: {
    total: number;
    returned: number;
    limit: number;
    hasMore: boolean;
  };
};

const utc = (isoDay: string) => new Date(`${isoDay}T00:00:00.000Z`);

const dayFormatter = new Intl.DateTimeFormat("de-DE", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "UTC",
});

const monthFormatter = new Intl.DateTimeFormat("de-DE", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** "27.11.2026" */
export const formatNoteDay = (isoDay: string) =>
  dayFormatter.format(utc(isoDay));

/** Rows under their month, in the order they come in (newest first). */
export function groupByMonth<T extends { date: string }>(rows: readonly T[]) {
  const months: Array<{ key: string; label: string; rows: T[] }> = [];
  for (const row of rows) {
    const key = row.date.slice(0, 7);
    const last = months.at(-1);
    if (last?.key === key) {
      last.rows.push(row);
    } else {
      months.push({
        key,
        label: monthFormatter.format(utc(`${key}-01`)),
        rows: [row],
      });
    }
  }
  return months;
}

const plural = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

export function linkedLabel(note: TimelineNote) {
  const { pageCount, keywordCount } = note.targetSummary;
  return (
    [
      pageCount > 0 ? plural(pageCount, "Seite", "Seiten") : null,
      keywordCount > 0 ? plural(keywordCount, "Keyword", "Keywords") : null,
    ]
      .filter(Boolean)
      .join(" · ") || "Nichts verknüpft"
  );
}

export function searchNotes(notes: readonly TimelineNote[], search: string) {
  const needle = search.trim().toLowerCase();
  if (!needle) return [...notes];

  return notes.filter((note) =>
    [
      note.note,
      note.date,
      formatNoteDay(note.date),
      linkedLabel(note),
      note.targetSummary.label,
      ...note.keywords,
      ...note.pages,
    ]
      .join(" ")
      .toLowerCase()
      .includes(needle),
  );
}

const decimal = new Intl.NumberFormat("de-DE", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** "+1,2 Plätze": the server's delta is already positive for better. */
export function formatPlaces(delta: number) {
  const value = Math.round(delta * 10) / 10;
  if (value === 0) return "±0 Plätze";
  const unit = Math.abs(value) === 1 ? "Platz" : "Plätze";
  return `${value > 0 ? "+" : "−"}${decimal.format(Math.abs(value))} ${unit}`;
}

export const PARTIAL_NOTE = "bisher, noch keine 14 Tage";

export type PositionAfter = {
  value: string;
  tone: DeltaTone;
  /** Lines under the value. */
  lines: string[];
};

/**
 * The right-hand column. The change and the average can cover different
 * targets, so they are never written as "before → after".
 */
export function positionAfter(note: TimelineNote): PositionAfter {
  const blank = (...lines: string[]): PositionAfter => ({
    value: "—",
    tone: "neutral",
    lines,
  });
  const { positionDelta, averagePosition, isPartial } = note.summary;

  if (note.keywordDetails.length + note.pageDetails.length === 0) {
    return blank("nichts verknüpft");
  }
  if (positionDelta === null && averagePosition === null) {
    return blank(isPartial ? "noch keine Daten" : "keine Daten");
  }

  const lines = [
    ...(positionDelta === null ? ["kein Vergleich"] : []),
    ...(averagePosition === null
      ? []
      : [`Ø ${decimal.format(averagePosition)}`]),
    ...(isPartial ? [PARTIAL_NOTE] : []),
  ];

  return positionDelta === null
    ? blank(...lines)
    : {
        value: formatPlaces(positionDelta),
        tone: deltaTone(positionDelta, { digits: 1 }),
        lines,
      };
}

export const CLICKS_HEADING = "Klicks, 14 Tage danach";
const count = (value: number) => value.toLocaleString("de-DE");

const percentChange = (percent: number) => {
  const sign = percent > 0 ? "+" : percent < 0 ? "−" : "±";
  return `${sign}${count(Math.abs(percent))} %`;
};

export type ClicksAfter = {
  value: string;
  tone: DeltaTone;
  /** Lines under the value. */
  lines: string[];
};

/**
 * The right-hand column. A change is shown for a complete window and for a
 * partial one, which compares as many final days after the note as before it.
 */
export function clicksAfter(window: ClicksWindow): ClicksAfter {
  const blank = (...lines: string[]): ClicksAfter => ({
    value: "—",
    tone: "neutral",
    lines,
  });

  if (window.status === "no-property") {
    return blank("Search Console nicht verbunden");
  }
  if (window.status === "no-data") return blank("keine Daten");
  const early = `erst ${window.afterFinalDays} ${window.afterFinalDays === 1 ? "Tag" : "Tage"} Daten`;
  if (window.status === "pending") {
    return blank(
      window.afterFinalDays === 0 ? "noch keine Daten danach" : early,
    );
  }
  if (window.status === "partial") {
    return window.deltaPercent === null
      ? blank(early)
      : {
          value: percentChange(window.deltaPercent),
          tone: deltaTone(window.deltaPercent, { digits: 0 }),
          lines: [early],
        };
  }
  if (
    window.status === "incomplete" ||
    window.before === null ||
    window.after === null
  ) {
    return blank(
      "Daten unvollständig",
      `davor ${window.beforeDaysWithData} von 14, danach ${window.afterDaysWithData} von 14 Tagen`,
    );
  }

  const sums = `${count(window.before)} → ${count(window.after)}`;
  return window.deltaPercent === null
    ? blank(sums, "kein Vergleich")
    : {
        value: percentChange(window.deltaPercent),
        tone: deltaTone(window.deltaPercent, { digits: 0 }),
        lines: [sums],
      };
}

/**
 * The drawer's small chart, or null if no day has data. A day without data
 * stays null, which the chart draws as a gap.
 */
export function clicksChart(window: ClicksWindow) {
  if (!window.daily.some((day) => day.clicks !== null)) return null;

  return {
    startDate: window.daily[0]!.date,
    endDate: window.daily.at(-1)!.date,
    points: window.daily.map((day) => ({ date: day.date, value: day.clicks })),
  };
}

export type ClicksCard = {
  key: "before" | "after";
  label: "Davor" | "Danach";
  value: string;
  change: string | null;
  tone: DeltaTone;
  /** Why there is no number, or no comparison. */
  note: string | null;
};

/** The drawer's two cards. A missing sum says why instead of showing 0. */
export function clicksCards(window: ClicksWindow): ClicksCard[] {
  const column = clicksAfter(window);
  const why = column.lines.join(" · ");
  const card = (
    key: ClicksCard["key"],
    label: ClicksCard["label"],
    sum: number | null,
  ): ClicksCard => ({
    key,
    label,
    value: sum === null ? "—" : count(sum),
    change: null,
    tone: "neutral",
    note: sum === null ? why : null,
  });

  const after = card("after", "Danach", window.after);
  if (window.after !== null) {
    if (window.deltaPercent === null) {
      after.note = "kein Vergleich";
    } else {
      after.change = column.value;
      after.tone = column.tone;
      if (window.status === "partial") after.note = column.lines.join(" · ");
    }
  }

  return [card("before", "Davor", window.before), after];
}

export function keywordTargetText(target: NoteTarget) {
  if (target.position === null) {
    return { text: "keine Daten", tone: "neutral" as DeltaTone };
  }
  const change =
    target.positionDelta === null
      ? "kein Vergleich"
      : formatPlaces(target.positionDelta);
  return {
    text: `Position ${decimal.format(target.position)} · ${change}`,
    tone: deltaTone(target.positionDelta, { digits: 1 }),
  };
}

/**
 * While the window is partial, fewer days are compared with a full 14, so the
 * percentage would mislead and is not shown.
 */
export function pageTargetText(target: NoteTarget, isPartial: boolean) {
  const neutral = (text: string) => ({ text, tone: "neutral" as DeltaTone });
  if (isPartial) return neutral("noch keine 14 Tage");
  const percent = target.clicksDeltaPercent;
  if (percent === null) return neutral("kein Vergleich");
  const sign = percent > 0 ? "+" : percent < 0 ? "−" : "±";
  return {
    text: `${sign}${Math.abs(percent).toLocaleString("de-DE")} % Klicks`,
    tone: deltaTone(percent, { digits: 0 }),
  };
}

/** Not shown while the window is partial: "kein Ranking" may just be early. */
export const rankingStatus = (note: TimelineNote) =>
  note.summary.isPartial ||
  note.keywordDetails.length + note.pageDetails.length === 0
    ? null
    : note.summary.status;
