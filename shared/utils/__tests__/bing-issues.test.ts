import { describe, expect, it } from "vitest";

import {
  bingIssueBit,
  decodeBingIssueFlags,
  isBingIssueKey,
} from "../bing-issues";

describe("decodeBingIssueFlags", () => {
  it("decodes known bits lowest first", () => {
    expect(decodeBingIssueFlags(1 | 8)).toEqual([
      { bit: 1, key: "redirect301" },
      { bit: 8, key: "serverError5xx" },
    ]);
  });

  it("marks unmapped bits as unknown with their number", () => {
    expect(decodeBingIssueFlags(4 | 128)).toEqual([
      { bit: 4, key: "clientError4xx" },
      { bit: 128, key: "unknown" },
    ]);
  });

  it("returns nothing for zero, null and garbage", () => {
    expect(decodeBingIssueFlags(0)).toEqual([]);
    expect(decodeBingIssueFlags(null)).toEqual([]);
    expect(decodeBingIssueFlags(-3)).toEqual([]);
    expect(decodeBingIssueFlags(1.5)).toEqual([]);
  });

  it("looks up bits by key", () => {
    expect(bingIssueBit("malware")).toBe(32);
    expect(isBingIssueKey("malware")).toBe(true);
    expect(isBingIssueKey("nope")).toBe(false);
  });
});
