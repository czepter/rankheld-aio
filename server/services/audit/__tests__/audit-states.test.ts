import { describe, expect, it } from "vitest";

import { findWorsened, type RecordedRun } from "#server/services/audit/states";

type Lists = Partial<{
  red: string[];
  yellow: string[];
  unchecked: string[];
}>;

const run = (
  pages: Record<string, Lists>,
  judgedChecks = ["a", "b"],
): RecordedRun => ({
  judgedChecks,
  rows: new Map(
    Object.entries(pages).map(([url, lists]) => [
      url,
      { red: [], yellow: [], unchecked: [], ...lists },
    ]),
  ),
});

const found = (current: RecordedRun, ...earlier: RecordedRun[]) =>
  findWorsened(current, earlier).map(
    (entry) => `${entry.url} ${entry.checkId} ${entry.previous}>${entry.state}`,
  );

describe("findWorsened", () => {
  it("reports green to yellow, green to red and yellow to red", () => {
    expect(
      found(run({ "/": { yellow: ["a"], red: ["b"] } }), run({ "/": {} })),
    ).toEqual(["/ b green>red", "/ a green>yellow"]);
    expect(
      found(run({ "/": { red: ["a"] } }), run({ "/": { yellow: ["a"] } })),
    ).toEqual(["/ a yellow>red"]);
  });

  it("says nothing about what stayed or improved", () => {
    expect(
      found(run({ "/": { yellow: ["a"] } }), run({ "/": { yellow: ["a"] } })),
    ).toEqual([]);
    expect(
      found(run({ "/": { yellow: ["a"] } }), run({ "/": { red: ["a"] } })),
    ).toEqual([]);
  });

  it("looks past runs that did not judge the page or the check", () => {
    expect(
      found(
        run({ "/": { red: ["a"] } }),
        run({ "/": { unchecked: ["a"] } }),
        run({ "/other": {} }),
        run({ "/": { red: ["a"] } }),
      ),
    ).toEqual([]);
    expect(
      found(
        run({ "/": { yellow: ["a"] } }),
        run({ "/": { unchecked: ["a"] } }),
        run({ "/": {} }),
      ),
    ).toEqual(["/ a green>yellow"]);
  });

  it("counts only a critical problem where there is no earlier state", () => {
    expect(
      found(run({ "/new": { red: ["a"], yellow: ["b"] } }), run({ "/": {} })),
    ).toEqual(["/new a null>red"]);
    // A check added since the earlier run was not green there.
    expect(
      found(run({ "/": { yellow: ["b"] } }), run({ "/": {} }, ["a"])),
    ).toEqual([]);
  });

  it("has nothing to say about the first recorded run", () => {
    expect(found(run({ "/": { red: ["a"] } }))).toEqual([]);
  });
});
