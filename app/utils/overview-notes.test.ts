import { describe, expect, it } from "vitest";

import {
  latestNotes,
  marksInRange,
  noteMarks,
  noteTitle,
  type OverviewNote,
} from "./overview-notes";
import { germanT } from "../test/locale-t";

const note = (
  id: string,
  date: string,
  overrides: Partial<OverviewNote> = {},
): OverviewNote => ({
  id,
  date,
  note: id,
  keywords: [],
  pages: [],
  kind: "note",
  createdAt: `${date}T10:00:00.000Z`,
  ...overrides,
});

const clicks = { startDate: "2026-10-31", endDate: "2026-11-27" };
const positions = { startDate: "2026-11-01", endDate: "2026-11-30" };

const notes = [
  note("newest", "2026-11-29"),
  note("price", "2026-11-24"),
  note("price-follow-up", "2026-11-24", {
    createdAt: "2026-11-24T12:00:00.000Z",
  }),
  note("relaunch", "2026-11-12", {
    keywords: ["a"],
    pages: ["https://example.com/x", "https://example.com/y"],
  }),
  note("update", "2026-11-03"),
  note("old", "2026-09-01"),
];

describe("noteTitle", () => {
  it("is the first line, cut at 80 characters", () => {
    expect(noteTitle("  Neue Preisseite live \nDetails")).toBe(
      "Neue Preisseite live",
    );
    const long = noteTitle("x".repeat(200));
    expect(long).toHaveLength(80);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("noteMarks", () => {
  const marks = noteMarks(notes, [clicks, positions]);

  it("numbers the note days oldest first, one number per day", () => {
    expect(marks.map((mark) => [mark.date, mark.number])).toEqual([
      ["2026-11-03", 2],
      ["2026-11-12", 3],
      ["2026-11-24", 4],
      ["2026-11-29", 5],
    ]);
    expect(marks[2]!.label).toBe("price · price-follow-up");
  });

  it("keeps the numbers when a chart shows only part of them", () => {
    expect(marksInRange(marks, clicks).map((mark) => mark.number)).toEqual([
      2, 3, 4,
    ]);
  });

  it("gives a note the same number whatever the chart window", () => {
    const narrow = noteMarks(notes, [
      { startDate: "2026-11-20", endDate: "2026-11-30" },
    ]);
    expect(narrow.map((mark) => [mark.date, mark.number])).toEqual([
      ["2026-11-24", 4],
      ["2026-11-29", 5],
    ]);
  });

  it("is empty without notes in range", () => {
    expect(noteMarks([note("old", "2026-09-01")], [clicks])).toEqual([]);
  });
});

describe("latestNotes", () => {
  const rows = latestNotes(
    germanT,
    notes,
    noteMarks(notes, [clicks, positions]),
    clicks,
  );

  it("lists the five newest, by date then creation time", () => {
    expect(rows.map((row) => row.id)).toEqual([
      "newest",
      "price-follow-up",
      "price",
      "relaunch",
      "update",
    ]);
    expect(rows[1]!.primary).toBe("24.11.2026 · price-follow-up");
  });

  it("passes the stored type on", () => {
    expect(
      latestNotes(
        germanT,
        [note("a", "2026-11-24", { kind: "incident" })],
        [],
        clicks,
      )[0]!.kind,
    ).toBe("incident");
  });

  it("names a mark only for days the clicks chart shows", () => {
    expect(rows[0]!.secondary).toBeUndefined();
    expect(rows[1]!.secondary).toBe("Marke 4");
    expect(rows[3]!.secondary).toBe("Marke 3");
  });

  it("shows the text after the first line next to the mark", () => {
    const [row] = latestNotes(
      germanT,
      [note("a", "2026-11-24", { note: "Neue Preisseite\nPreise und FAQ" })],
      [{ date: "2026-11-24", number: 5, label: "a" }],
      clicks,
    );
    expect(row!.primary).toBe("24.11.2026 · Neue Preisseite");
    expect(row!.secondary).toBe("Marke 5 · Preise und FAQ");
  });

  it("keeps a long first line whole for the list to clip", () => {
    const long = "x".repeat(200);
    const [row] = latestNotes(
      germanT,
      [note("a", "2026-11-24", { note: long })],
      [],
      clicks,
    );
    expect(row!.primary).toBe(`24.11.2026 · ${long}`);
  });

  it("takes the clicks effect from the notes page, a dash without one", () => {
    const effects = new Map([
      ["price", { value: "+6 %", tone: "better" as const }],
    ]);
    const withEffects = latestNotes(germanT, notes, [], clicks, effects);
    expect(withEffects.find((row) => row.id === "price")).toMatchObject({
      value: "+6 %",
      tone: "better",
    });
    expect(withEffects.find((row) => row.id === "update")).toMatchObject({
      value: "—",
      tone: "neutral",
    });
  });
});
