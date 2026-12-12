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
