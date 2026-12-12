import { describe, expect, it } from "vitest";

import {
  detectDelimiter,
  isKeywordHeaderCell,
  parseCsv,
  readCsv,
  stripBom,
} from "../csv-reader";

describe("csv reader", () => {
  it("strips a byte order mark", () => {
    expect(stripBom("﻿keyword")).toBe("keyword");
    expect(stripBom("keyword")).toBe("keyword");
  });

  it("detects comma, semicolon and tab", () => {
    expect(detectDelimiter("a,b\nc,d")).toBe(",");
    expect(detectDelimiter("a;b\nc;d")).toBe(";");
    expect(detectDelimiter("a\tb\nc\td")).toBe("\t");
    expect(detectDelimiter("just one column")).toBe(",");
  });

  it("splits at the delimiter that reads every row alike, preferring tab and semicolon on a tie", () => {
    // "hotel jena;1,20" is two cells with ";" and two with ",": the semicolon wins.
    expect(readCsv("hotel jena;1,20").rows).toEqual([["hotel jena", "1,20"]]);
    // The comma gives rows of different widths, the semicolon does not.
    const read = readCsv("Keyword;Volumen\nhotel, jena;10");
    expect(read.delimiter).toBe(";");
    expect(read.rows[1]).toEqual(["hotel, jena", "10"]);
    expect(detectDelimiter("a\tb,c\nd\te,f")).toBe("\t");
  });

  it("keeps a line whole when no delimiter splits all rows alike", () => {
    // One keyword per line, one of them with a comma.
    const read = readCsv("hotel, jena\ncafe\nbar");
    expect(read.rows.map((row) => row[0])).toEqual(["hotel, jena", "cafe", "bar"]);
  });

  it("does not count delimiters inside quotes", () => {
    expect(detectDelimiter('"a,b,c";d\n"e,f";g')).toBe(";");
  });

  it("reads quoted cells with delimiters, doubled quotes and line breaks", () => {
    expect(parseCsv('"a, b","say ""hi""","x\ny"\nz,1,2', ",")).toEqual([
      ["a, b", 'say "hi"', "x\ny"],
      ["z", "1", "2"],
    ]);
  });

  it("ends a row at \\r\\n, \\n and \\r alike", () => {
    expect(parseCsv("a\r\nb\nc\rd", ",")).toEqual([["a"], ["b"], ["c"], ["d"]]);
  });

  it("keeps blank rows in between and drops the ones at the end", () => {
    expect(readCsv("a\n\nb\n\n").rows).toEqual([["a"], [""], ["b"]]);
    expect(readCsv("a\nb\n").rows).toEqual([["a"], ["b"]]);
    expect(readCsv("").rows).toEqual([]);
  });

  it("reads a semicolon text with a BOM", () => {
    const read = readCsv("﻿keyword;volume\nhotel;10");
    expect(read.delimiter).toBe(";");
    expect(read.rows).toEqual([
      ["keyword", "volume"],
      ["hotel", "10"],
    ]);
  });

  it("knows the header names of a keyword column", () => {
    expect(isKeywordHeaderCell("Keyword")).toBe(true);
    expect(isKeywordHeaderCell(" Suchbegriff ")).toBe(true);
    expect(isKeywordHeaderCell("query")).toBe(true);
    expect(isKeywordHeaderCell("hotel")).toBe(false);
    expect(isKeywordHeaderCell(undefined)).toBe(false);
  });
});
