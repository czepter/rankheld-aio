import { describe, expect, it } from "vitest";

import { parseSavedKeywordListQuery } from "../saved-keywords";

describe("parseSavedKeywordListQuery", () => {
  it("reads filters, sort and paging", () => {
    const parsed = parseSavedKeywordListQuery({
      q: " hotel ",
      include: "a, b",
      exclude: "c",
      volumeMin: "10",
      cpcMax: "2.5",
      "tag[]": ["1", "2"],
      location: "2276",
      sort: "volume",
      dir: "asc",
      page: "2",
      pageSize: "100",
    });
    expect(parsed).toEqual({
      ok: true,
      query: {
        q: "hotel",
        include: ["a", "b"],
        exclude: ["c"],
        volumeMin: 10,
        cpcMax: 2.5,
        tag: [1, 2],
        location: [2276],
        sort: "volume",
        dir: "asc",
        page: 2,
        pageSize: 100,
      },
    });
  });

  it("accepts 20 include terms and refuses a 21st", () => {
    const terms = (n: number) =>
      Array.from({ length: n }, (_, i) => `t${i}`).join(",");
    expect(parseSavedKeywordListQuery({ include: terms(20) }).ok).toBe(true);
    expect(parseSavedKeywordListQuery({ include: terms(21) }).ok).toBe(false);
    expect(parseSavedKeywordListQuery({ exclude: terms(21) }).ok).toBe(false);
  });

  it("refuses an unknown sort key, another page size and a bad direction", () => {
    expect(parseSavedKeywordListQuery({ sort: "popularity" }).ok).toBe(false);
    expect(parseSavedKeywordListQuery({ pageSize: "75" }).ok).toBe(false);
    for (const size of ["50", "100", "250"]) {
      expect(parseSavedKeywordListQuery({ pageSize: size }).ok).toBe(true);
    }
    expect(parseSavedKeywordListQuery({ dir: "up" }).ok).toBe(false);
    expect(parseSavedKeywordListQuery({ page: "0" }).ok).toBe(false);
  });

  it("refuses a tag list that is not ids and numbers that are not numbers", () => {
    expect(parseSavedKeywordListQuery({ tag: "x" }).ok).toBe(false);
    expect(parseSavedKeywordListQuery({ volumeMin: "abc" }).ok).toBe(false);
  });

  it("refuses values that would reach the database as errors", () => {
    const refused = (raw: Record<string, unknown>) =>
      expect(parseSavedKeywordListQuery(raw).ok, JSON.stringify(raw)).toBe(false);
    refused({ volumeMin: "1.5" });
    refused({ difficultyMax: "2.5" });
    refused({ volumeMin: "99999999999" });
    refused({ difficultyMin: "70000" });
    refused({ cpcMax: "1e300" });
    refused({ page: "1e300" });
    refused({ page: "100001" });
    refused({ tag: "99999999999" });
    refused({ location: "1e12" });
    refused({ q: "a\u0000b" });
    refused({ include: "ok,bad\u0000" });
    refused({ exclude: "lone \uD800" });
    expect(parseSavedKeywordListQuery({ cpcMin: "0.5", volumeMax: "2147483647" }).ok).toBe(true);
  });

  it("answers an empty query with an empty query", () => {
    expect(parseSavedKeywordListQuery({})).toEqual({ ok: true, query: {} });
  });

  it("reads untagged as a switch", () => {
    for (const untagged of ["1", "true", true]) {
      expect(parseSavedKeywordListQuery({ untagged })).toEqual({
        ok: true,
        query: { untagged: true },
      });
    }
    expect(parseSavedKeywordListQuery({ untagged: "0" })).toEqual({
      ok: true,
      query: {},
    });
  });

});
