import { describe, expect, it } from "vitest";
import {
  trackedKeywordGroups,
  trackedKeywordGroupRules,
  trackedKeywords,
} from "../schema.postgres";

describe("tracked keyword groups schema", () => {
  it("defines trackedKeywordGroups with id/cuid/projectId/name", () => {
    expect(trackedKeywordGroups.name).toBeDefined();
    expect(trackedKeywordGroups.projectId).toBeDefined();
    expect(trackedKeywordGroups.cuid).toBeDefined();
  });

  it("defines trackedKeywordGroupRules with groupId/mode/term/normalizedTerm", () => {
    expect(trackedKeywordGroupRules.groupId).toBeDefined();
    expect(trackedKeywordGroupRules.mode).toBeDefined();
    expect(trackedKeywordGroupRules.term).toBeDefined();
    expect(trackedKeywordGroupRules.normalizedTerm).toBeDefined();
  });

  it("adds a nullable groupId column to trackedKeywords", () => {
    expect(trackedKeywords.groupId).toBeDefined();
  });
});
