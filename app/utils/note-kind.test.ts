import { describe, expect, it } from "vitest";

import {
  ALL_NOTE_KINDS,
  filterNotesByKind,
  noteKindLabel,
  noteKindOptions,
} from "./note-kind";

describe("note type labels", () => {
  it("names the four stored types in German", () => {
    expect(
      ["note", "measure", "incident", "experiment"].map((kind) =>
        noteKindLabel(kind),
      ),
    ).toEqual(["Notiz", "Maßnahme", "Vorfall", "Experiment"]);
  });

  it("shows an unknown stored value as it is", () => {
    expect(noteKindLabel("rollout")).toBe("rollout");
    expect(noteKindLabel("constructor")).toBe("constructor");
  });
});

describe("the type filter", () => {
  const notes = [
    { id: 1, kind: "rollout" },
    { id: 2, kind: "incident" },
    { id: 3, kind: "note" },
    { id: 4, kind: "incident" },
  ];

  it("offers only the types that are present", () => {
    expect(noteKindOptions(notes)).toEqual([
      { value: ALL_NOTE_KINDS, label: "Alle" },
      { value: "note", label: "Notiz" },
      { value: "incident", label: "Vorfall" },
      { value: "rollout", label: "rollout" },
    ]);
    expect(noteKindOptions([])).toEqual([
      { value: ALL_NOTE_KINDS, label: "Alle" },
    ]);
  });

  it("keeps all notes or those of one type", () => {
    expect(filterNotesByKind(notes, ALL_NOTE_KINDS)).toHaveLength(4);
    expect(filterNotesByKind(notes, "incident").map((n) => n.id)).toEqual([
      2, 4,
    ]);
  });
});
