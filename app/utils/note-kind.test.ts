import { describe, expect, it } from "vitest";

import { noteKindLabel } from "./note-kind";

describe("note type labels", () => {
  it("names the four stored types in German", () => {
    expect(
      ["note", "measure", "incident", "experiment"].map(noteKindLabel),
    ).toEqual(["Notiz", "Maßnahme", "Vorfall", "Experiment"]);
  });

  it("shows an unknown stored value as it is", () => {
    expect(noteKindLabel("rollout")).toBe("rollout");
    expect(noteKindLabel("constructor")).toBe("constructor");
  });
});
