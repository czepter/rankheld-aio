import { describe, expect, it } from "vitest";

import {
  countFilterConditions,
  scopeConditionCount,
} from "../domain-research-filters";
import { LABS_MAX_FILTER_CONDITIONS } from "../domain-research-prices";

describe("countFilterConditions", () => {
  it("counts nothing for no filter on the provider's own target", () => {
    expect(countFilterConditions(undefined, "subdomains")).toBe(0);
    expect(countFilterConditions({}, "subdomains")).toBe(0);
  });

  it("counts one per range bound", () => {
    expect(
      countFilterConditions(
        {
          volume: { min: 100 },
          traffic: { min: 1, max: 50 },
          rank: { max: 10 },
        },
        "subdomains",
      ),
    ).toBe(4);
    // A bound of 0 is a bound.
    expect(countFilterConditions({ rank: { min: 0 } }, "subdomains")).toBe(1);
  });

  it("counts one per include and exclude term, not blank ones", () => {
    expect(
      countFilterConditions(
        { include: ["a", "b", " "], exclude: ["c"] },
        "subdomains",
      ),
    ).toBe(3);
  });

  it("counts equal terms once, however they were typed", () => {
    expect(
      countFilterConditions(
        { include: ["Hotel", "hotel ", "HOTEL"], exclude: ["%", " % "] },
        "subdomains",
      ),
    ).toBe(1);
    // Nine typed, three distinct: under the limit of 8.
    expect(
      countFilterConditions(
        { include: ["a", "A", "a ", "b", "B", "b ", "c", "C", "c "] },
        "folder",
      ),
    ).toBe(4);
  });

  it("counts a search of only percent signs on the pages table, not on the keywords table", () => {
    expect(countFilterConditions({ search: "%" }, "subdomains")).toBe(0);
    expect(countFilterConditions({ search: "%" }, "subdomains", "pages")).toBe(
      1,
    );
  });

  it("counts the text search once", () => {
    expect(countFilterConditions({ search: "hotel" }, "subdomains")).toBe(1);
    expect(countFilterConditions({ search: "  " }, "subdomains")).toBe(0);
  });

  it("counts a scope that is a condition on the address", () => {
    expect(scopeConditionCount("subdomains")).toBe(0);
    expect(scopeConditionCount("domain")).toBe(1);
    expect(scopeConditionCount("folder")).toBe(1);
    expect(scopeConditionCount("url")).toBe(1);
    expect(countFilterConditions({ volume: { min: 10 } }, "folder")).toBe(2);
  });

  it("counts the pages table's own ranges", () => {
    expect(
      countFilterConditions(
        { keywordCount: { min: 3 }, traffic: { max: 9 }, search: "/blog" },
        "subdomains",
      ),
    ).toBe(3);
  });

  it("goes above the limit at nine conditions", () => {
    const filters = {
      include: ["a", "b", "c"],
      volume: { min: 1, max: 2 },
      cpc: { min: 1, max: 2 },
      rank: { max: 10 },
    };
    expect(countFilterConditions(filters, "subdomains")).toBe(8);
    expect(countFilterConditions(filters, "subdomains")).toBeLessThanOrEqual(
      LABS_MAX_FILTER_CONDITIONS,
    );
    expect(countFilterConditions(filters, "folder")).toBe(9);
    expect(countFilterConditions(filters, "folder")).toBeGreaterThan(
      LABS_MAX_FILTER_CONDITIONS,
    );
  });
});
