import { describe, expect, it } from "vitest";

import { serializeTsv } from "../table-export";

const cell = (value: string) =>
  serializeTsv(
    [{ key: "v", headerKey: "v", type: "text", value: (row: string) => row }],
    [value],
    (key) => key,
  ).split(/\r?\n/)[1]!;

describe("the formula guard", () => {
  it("guards a sign behind a zero-width character and a full-width sign", () => {
    for (const value of [
      "​=1+1",
      "﻿​+1",
      "⁠@SUM(1)",
      "＝1+1",
      "＋1",
      "－1",
      "＠x",
    ]) {
      expect(cell(value), JSON.stringify(value)).toBe(`'${value}`);
    }
  });

  it("leaves text with a sign further in alone", () => {
    expect(cell("a=1")).toBe("a=1");
    expect(cell("​text")).toBe("​text");
  });
});
