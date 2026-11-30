/* The notes of a keyword page: the API compares a linked keyword by its exact
   spelling, so the composable asks for the range and filters itself. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";
import { useDetailNotes, type DetailNotesSource } from "./useDetailNotes";
import type { OverviewNote } from "~/utils/overview-notes";

const note = (id: string, date: string, keywords: string[]): OverviewNote => ({
  id,
  date,
  note: id,
  keywords,
  pages: [],
  kind: "note",
  createdAt: `${date}T10:00:00.000Z`,
});

/* "fürth" with a composed ü, and the same word as u + combining diaeresis. */
const COMPOSED = "hochzeitsfotograf fürth";
const DECOMPOSED = "Hochzeitsfotograf  FÜRTH ";

const NOTES = [
  note("spelled", "2026-03-02", [" Hochzeitsfotograf  JENA "]),
  note("second", "2026-03-04", ["anderes", "hochzeitsfotograf\tjena"]),
  note("other", "2026-03-03", ["hochzeitsfotograf weimar"]),
  note("prefix", "2026-03-05", ["hochzeitsfotograf"]),
  note("unlinked", "2026-03-06", []),
  note("umlaut", "2026-03-07", [DECOMPOSED]),
];

function run(source: DetailNotesSource | null) {
  const urls: string[] = [];
  vi.stubGlobal("computed", vue.computed);
  vi.stubGlobal("toValue", vue.toValue);
  vi.stubGlobal("useAsyncData", (_key: unknown, handler: () => unknown) => {
    handler();
    return {
      data: vue.ref({ annotations: NOTES }),
      error: vue.ref(),
      refresh: async () => {},
    };
  });
  vi.stubGlobal("$fetch", (url: string) => {
    urls.push(url);
  });
  const result = useDetailNotes("p1", () => source);
  return {
    ids: result.notes.value.map((entry) => entry.id),
    marks: result.marks.value.map((mark) => mark.label),
    urls,
  };
}

const range = { startDate: "2026-03-01", endDate: "2026-03-31" };

describe("useDetailNotes", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps notes whose linked keyword differs only in case and spacing", () => {
    const { ids, marks, urls } = run({
      ...range,
      keyword: "hochzeitsfotograf jena",
    });

    expect(ids).toEqual(["spelled", "second"]);
    expect(marks).toEqual(["spelled", "second"]);
    expect(urls).toEqual([
      "/api/projects/p1/annotations?startDate=2026-03-01&endDate=2026-03-31",
    ]);
  });

  it("matches a decomposed umlaut with a composed one, both ways", () => {
    expect(run({ ...range, keyword: COMPOSED }).ids).toEqual(["umlaut"]);
    expect(run({ ...range, keyword: COMPOSED.normalize("NFD") }).ids).toEqual([
      "umlaut",
    ]);
  });

  it("shows no note for a keyword without one, or without a text", () => {
    expect(run({ ...range, keyword: "hochzeitsfotograf erfurt" }).ids).toEqual(
      [],
    );
    expect(run({ ...range, keyword: " " }).marks).toEqual([]);
    expect(run(null).urls).toEqual([]);
  });

  it("still sends the page and leaves its notes unfiltered", () => {
    const { ids, urls } = run({ ...range, page: "https://example.com/a" });

    expect(ids).toHaveLength(NOTES.length);
    expect(urls[0]).toContain("page=https%3A%2F%2Fexample.com%2Fa");
  });

  it("does not rewrite the stored spelling", () => {
    run({ ...range, keyword: "hochzeitsfotograf jena" });

    expect(NOTES[0]!.keywords).toEqual([" Hochzeitsfotograf  JENA "]);
  });
});
