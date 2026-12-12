import { describe, expect, it } from "vitest";

import { classifyImport, parseImportText } from "../saved-keyword-import";

function cells(text: string, format: "lines" | "csv" = "lines") {
  const parsed = parseImportText(text, format);
  if (!parsed.ok) throw new Error(parsed.code);
  return parsed;
}

describe("parseImportText", () => {
  it("takes one keyword per line and drops trailing blank lines", () => {
    const parsed = cells("hotel jena\r\ncafe\n\n");
    expect(parsed.cells).toEqual([
      { row: 1, keyword: "hotel jena" },
      { row: 2, keyword: "cafe" },
    ]);
    expect(parsed.headerSkipped).toBe(false);
  });

  it("keeps a whole line as the keyword, commas included", () => {
    expect(cells("hotel, jena").cells[0]!.keyword).toBe("hotel, jena");
  });

  it("skips a header row and numbers the data rows from 1", () => {
    const parsed = cells("Keyword;Volume\nhotel;10\ncafe;5", "csv");
    expect(parsed.headerSkipped).toBe(true);
    expect(parsed.cells).toEqual([
      { row: 1, keyword: "hotel" },
      { row: 2, keyword: "cafe" },
    ]);
  });

  it("keeps a blank row in the middle as a row", () => {
    expect(cells("a\n\nb").cells.map((c) => c.keyword)).toEqual(["a", "", "b"]);
  });

  it("refuses more than 2,000 rows and more than 1 MiB", () => {
    const rows = Array.from({ length: 2001 }, (_, i) => `kw ${i}`).join("\n");
    expect(parseImportText(rows, "lines")).toEqual({ ok: false, code: "too_many_rows" });
    expect(
      parseImportText(Array.from({ length: 2000 }, (_, i) => `kw ${i}`).join("\n"), "lines").ok,
    ).toBe(true);
    expect(parseImportText("a".repeat(1024 * 1024 + 1), "lines")).toEqual({
      ok: false,
      code: "import_too_large",
    });
  });
});

describe("classifyImport", () => {
  it("counts new, existing, duplicate, invalid and over-limit rows in order", () => {
    const { cells: input } = cells(
      ["alpha", "Alpha", "beta", "", "x".repeat(201), "gamma", "delta"].join("\n"),
    );
    const result = classifyImport(input, (key) => key === "beta", 2);
    expect(result.counts).toEqual({
      new: 2,
      existing: 1,
      duplicate: 1,
      invalid: 2,
      over_limit: 1,
    });
    expect(result.fresh.map((r) => r.normalizedKeyword)).toEqual(["alpha", "gamma"]);
    expect(result.existing.map((r) => r.normalizedKeyword)).toEqual(["beta"]);
    expect(result.rows.map((r) => [r.row, r.status, r.reason])).toEqual([
      [2, "duplicate", "repeated_in_input"],
      [3, "existing", "already_saved"],
      [4, "invalid", "empty"],
      [5, "invalid", "too_long"],
      [7, "over_limit", "over_limit"],
    ]);
  });

  it("marks control characters and lone surrogates as invalid", () => {
    const { cells: input } = cells("ok\nbad\u0000row\nlone \uD800 x\nfine");
    const result = classifyImport(input, () => false, 10);
    expect(result.counts).toMatchObject({ new: 2, invalid: 2 });
    expect(result.rows.map((r) => r.reason)).toEqual([
      "invalid_characters",
      "invalid_characters",
    ]);
  });

  it("reads the same keyword in different case and spacing as one", () => {
    const { cells: input } = cells("Hotel  Jena\nhotel jena");
    expect(classifyImport(input, () => false, 10).counts.duplicate).toBe(1);
  });

  it("an existing row costs no capacity", () => {
    const { cells: input } = cells("a\nb");
    const result = classifyImport(input, (key) => key === "a", 1);
    expect(result.counts.new).toBe(1);
    expect(result.counts.over_limit).toBe(0);
  });
});
