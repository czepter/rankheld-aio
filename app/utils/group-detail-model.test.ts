import { describe, expect, it } from "vitest";
import { groupCoverageFacts, groupSaveErrorKey } from "./group-detail-model";

describe("group detail", () => {
  it("lists the coverage with its changes and skips an unknown best position", () => {
    const facts = groupCoverageFacts((key) => key, {
      pageCount: 14,
      pageCountDelta: 2,
      bestPosition: null,
      bestPositionDelta: 0,
      top3Count: 1,
      top3CountDelta: -1,
      top10Count: 6,
      top10CountDelta: 0,
    });
    expect(facts.map((fact) => [fact.key, fact.value])).toEqual([
      ["pages", "14 (+2)"],
      ["top3", "1 (−1)"],
      ["top10", "6 (±0)"],
    ]);
  });

  it("names a duplicate group name", () => {
    expect(
      groupSaveErrorKey({
        data: { statusMessage: "Gruppenname bereits vergeben" },
      }),
    ).toBe("detail.group.duplicateName");
    expect(groupSaveErrorKey({ statusCode: 409 })).toBe(
      "detail.group.duplicateName",
    );
    expect(groupSaveErrorKey(new Error("offline"))).toBe(
      "detail.group.saveError",
    );
  });
});
