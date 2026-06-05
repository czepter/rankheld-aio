import { describe, expect, it } from "vitest";
import { compareTableCellValues } from "../prototype-data-table-sort";

describe("compareTableCellValues", () => {
  it("sorts German short date labels chronologically", () => {
    const values = ["1. Apr. 2026", "1. Juni 2026"];

    expect([...values].sort(compareTableCellValues)).toEqual([
      "1. Apr. 2026",
      "1. Juni 2026",
    ]);
    expect(
      [...values].sort((left, right) => -compareTableCellValues(left, right)),
    ).toEqual(["1. Juni 2026", "1. Apr. 2026"]);
  });
});
