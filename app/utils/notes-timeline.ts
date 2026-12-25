/* The rows, the right-hand column and the drawer of the Notizen page. */
import {
  deltaTone,
  type DeltaTone,
  type DeltaTranslate,
} from "~~/shared/utils/rh-delta";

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

const say = (t: DeltaTranslate, key: string, named = {}, plural?: number) =>
  t(`notesPage.${key}`, named, plural);

export function linkedLabel(note: TimelineNote, t: DeltaTranslate) {
  const { pageCount, keywordCount } = note.targetSummary;
  return (
    [
      pageCount > 0 ? say(t, "pageCount", { n: pageCount }, pageCount) : null,
      keywordCount > 0
        ? say(t, "keywordCount", { n: keywordCount }, keywordCount)
        : null,
    ]
      .filter(Boolean)
      .join(" · ") || say(t, "nothingLinked")
  );
}

export function searchNotes(
  notes: readonly TimelineNote[],
  search: string,
  t: DeltaTranslate,
) {
  const needle = search.trim().toLowerCase();
  if (!needle) return [...notes];

  return notes.filter((note) =>
    [
      note.note,
      note.date,
      formatNoteDay(note.date),
      linkedLabel(note, t),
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
export function formatPlaces(delta: number, t: DeltaTranslate) {
  const value = Math.round(delta * 10) / 10;
  if (value === 0) return say(t, "placesUnchanged");
  return say(
    t,
    "places",
    {
      sign: value > 0 ? "+" : "−",
      n: decimal.format(Math.abs(value)),
    },
    Math.abs(value) === 1 ? 1 : 2,
  );
}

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
export function positionAfter(
  note: TimelineNote,
  t: DeltaTranslate,
): PositionAfter {
  const blank = (...lines: string[]): PositionAfter => ({
    value: "—",
    tone: "neutral",
    lines,
  });
  const { positionDelta, averagePosition, isPartial } = note.summary;

  if (note.keywordDetails.length + note.pageDetails.length === 0) {
    return blank(say(t, "nothingLinkedYet"));
  }
  if (positionDelta === null && averagePosition === null) {
    return blank(say(t, isPartial ? "noDataYet" : "noData"));
  }

  const lines = [
    ...(positionDelta === null ? [say(t, "noComparison")] : []),
    ...(averagePosition === null
      ? []
      : [`Ø ${decimal.format(averagePosition)}`]),
    ...(isPartial ? [say(t, "partialNote")] : []),
  ];

  return positionDelta === null
    ? blank(...lines)
    : {
        value: formatPlaces(positionDelta, t),
        tone: deltaTone(positionDelta, { digits: 1 }),
        lines,
      };
}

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
export function clicksAfter(
  window: ClicksWindow,
  t: DeltaTranslate,
): ClicksAfter {
  const blank = (...lines: string[]): ClicksAfter => ({
    value: "—",
    tone: "neutral",
    lines,
  });

  if (window.status === "no-property") {
    return blank(say(t, "notConnected"));
  }
  if (window.status === "no-data") return blank(say(t, "noData"));
  const early = say(
    t,
    "onlyDays",
    { n: window.afterFinalDays },
    window.afterFinalDays,
  );
  if (window.status === "pending") {
    return blank(window.afterFinalDays === 0 ? say(t, "noDataAfter") : early);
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
      say(t, "incomplete"),
      say(t, "incompleteDays", {
        before: window.beforeDaysWithData,
        after: window.afterDaysWithData,
      }),
    );
  }

  const sums = `${count(window.before)} → ${count(window.after)}`;
  return window.deltaPercent === null
    ? blank(sums, say(t, "noComparison"))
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
  label: string;
  value: string;
  change: string | null;
  tone: DeltaTone;
  /** Why there is no number, or no comparison. */
  note: string | null;
};

/** The drawer's two cards. A missing sum says why instead of showing 0. */
export function clicksCards(
  window: ClicksWindow,
  t: DeltaTranslate,
): ClicksCard[] {
  const column = clicksAfter(window, t);
  const why = column.lines.join(" · ");
  const card = (
    key: ClicksCard["key"],
    label: string,
    sum: number | null,
  ): ClicksCard => ({
    key,
    label,
    value: sum === null ? "—" : count(sum),
    change: null,
    tone: "neutral",
    note: sum === null ? why : null,
  });

  const after = card("after", say(t, "after"), window.after);
  if (window.after !== null) {
    if (window.deltaPercent === null) {
      after.note = say(t, "noComparison");
    } else {
      after.change = column.value;
      after.tone = column.tone;
      if (window.status === "partial") after.note = column.lines.join(" · ");
    }
  }

  return [card("before", say(t, "before"), window.before), after];
}

export function keywordTargetText(target: NoteTarget, t: DeltaTranslate) {
  if (target.position === null) {
    return { text: say(t, "noData"), tone: "neutral" as DeltaTone };
  }
  const change =
    target.positionDelta === null
      ? say(t, "noComparison")
      : formatPlaces(target.positionDelta, t);
  return {
    text: say(t, "positionChange", {
      position: decimal.format(target.position),
      change,
    }),
    tone: deltaTone(target.positionDelta, { digits: 1 }),
  };
}

/**
 * While the window is partial, fewer days are compared with a full 14, so the
 * percentage would mislead and is not shown.
 */
export function pageTargetText(
  target: NoteTarget,
  isPartial: boolean,
  t: DeltaTranslate,
) {
  const neutral = (text: string) => ({ text, tone: "neutral" as DeltaTone });
  if (isPartial) return neutral(say(t, "notYet14Days"));
  const percent = target.clicksDeltaPercent;
  if (percent === null) return neutral(say(t, "noComparison"));
  const sign = percent > 0 ? "+" : percent < 0 ? "−" : "±";
  return {
    text: say(t, "clicksPercent", {
      sign,
      n: Math.abs(percent).toLocaleString("de-DE"),
    }),
    tone: deltaTone(percent, { digits: 0 }),
  };
}

const STATUS_KEYS: Record<NoteStatus, string> = {
  rankt: "ranking",
  teilweise: "partly",
  "kein Ranking": "none",
};

/** Not shown while the window is partial: "kein Ranking" may just be early. */
export const rankingStatus = (note: TimelineNote, t: DeltaTranslate) =>
  note.summary.isPartial ||
  note.keywordDetails.length + note.pageDetails.length === 0
    ? null
    : say(t, `status.${STATUS_KEYS[note.summary.status]}`);
