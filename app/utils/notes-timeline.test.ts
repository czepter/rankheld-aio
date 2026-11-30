import { describe, expect, it } from "vitest";
import {
  formatPlaces,
  groupByMonth,
  keywordTargetText,
  linkedLabel,
  pageTargetText,
  PARTIAL_NOTE,
  positionAfter,
  rankingStatus,
  searchNotes,
  type NoteTarget,
  type TimelineNote,
} from "./notes-timeline";

const target = (extra: Partial<NoteTarget> = {}): NoteTarget => ({
  value: "hochzeitsfotograf jena",
  status: "rankt",
  position: 4.2,
  positionDelta: 1,
  clicksDeltaPercent: 12,
  ...extra,
});

const note = (
  summary: Partial<TimelineNote["summary"]> = {},
  extra: Partial<TimelineNote> = {},
): TimelineNote => ({
  id: "a",
  date: "2026-11-03",
  note: "Startseite überarbeitet",
  keywords: ["hochzeitsfotograf jena"],
  pages: [],
  kind: "note",
  targetSummary: { keywordCount: 1, pageCount: 0, label: "1 Keyword" },
  summary: {
    status: "rankt",
    averagePosition: 4.2,
    positionDelta: 1.3,
    isPartial: false,
    ...summary,
  },
  keywordDetails: [target()],
  pageDetails: [],
  ...extra,
});

describe("month grouping", () => {
  it("keeps the order and names each month once", () => {
    const months = groupByMonth([
      { date: "2026-11-20" },
      { date: "2026-11-03" },
      { date: "2026-09-30" },
    ]);

    expect(months.map((month) => [month.label, month.rows.length])).toEqual([
      ["November 2026", 2],
      ["September 2026", 1],
    ]);
  });
});

describe("the position column", () => {
  it("shows the signed change and the average, never before and after", () => {
    expect(positionAfter(note())).toEqual({
      value: "+1,3 Plätze",
      tone: "better",
      lines: ["Ø 4,2"],
    });
    expect(positionAfter(note({ positionDelta: -2 })).tone).toBe("worse");
  });

  it("says that nothing is linked", () => {
    const unlinked = note({}, { keywordDetails: [] });
    expect(positionAfter(unlinked)).toEqual({
      value: "—",
      tone: "neutral",
      lines: ["nichts verknüpft"],
    });
  });

  it("says that there is no comparison", () => {
    expect(positionAfter(note({ positionDelta: null }))).toEqual({
      value: "—",
      tone: "neutral",
      lines: ["kein Vergleich", "Ø 4,2"],
    });
  });

  it("tells a window without data apart from one still running", () => {
    const none = { positionDelta: null, averagePosition: null };
    expect(positionAfter(note(none)).lines).toEqual(["keine Daten"]);
    expect(positionAfter(note({ ...none, isPartial: true })).lines).toEqual([
      "noch keine Daten",
    ]);
  });

  it("marks values of a partial window", () => {
    expect(positionAfter(note({ isPartial: true })).lines).toContain(
      PARTIAL_NOTE,
    );
  });
});

describe("drawer targets", () => {
  it("writes places with their sign", () => {
    expect(formatPlaces(1)).toBe("+1,0 Platz");
    expect(formatPlaces(-0.8)).toBe("−0,8 Plätze");
    expect(formatPlaces(0)).toBe("±0 Plätze");
  });

  it("writes position and change of a keyword", () => {
    expect(keywordTargetText(target()).text).toBe("Position 4,2 · +1,0 Platz");
    expect(keywordTargetText(target({ position: null })).text).toBe(
      "keine Daten",
    );
  });

  it("shows no click percentage for a partial window", () => {
    expect(pageTargetText(target(), true).text).toBe("noch keine 14 Tage");
    expect(pageTargetText(target(), false).text).toBe("+12 % Klicks");
    expect(
      pageTargetText(target({ clicksDeltaPercent: null }), false).text,
    ).toBe("kein Vergleich");
  });

  it("gives no ranking status while the window is partial", () => {
    expect(rankingStatus(note({ isPartial: true }))).toBeNull();
    expect(rankingStatus(note({}, { keywordDetails: [] }))).toBeNull();
    expect(rankingStatus(note())).toBe("rankt");
  });
});

describe("search", () => {
  it("matches text, both date forms and the linked targets", () => {
    const notes = [note()];
    for (const needle of ["startseite", "03.11.2026", "2026-11", "jena"]) {
      expect(searchNotes(notes, needle), needle).toHaveLength(1);
    }
    expect(searchNotes(notes, "sitemap")).toHaveLength(0);
  });

  it("counts the linked targets in German", () => {
    expect(linkedLabel(note())).toBe("1 Keyword");
  });
});
