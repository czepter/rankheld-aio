import { describe, expect, it } from "vitest";

import { germanT } from "../test/locale-t";
import type { MilestoneKey, MilestoneTrack } from "~~/shared/types/milestones";
import { MILESTONE_LADDERS, buildTrack } from "~~/shared/utils/milestones";

import {
  firstOpenKey,
  milestoneSteps,
  milestoneTile,
  shortLevel,
} from "./milestones";

/** A track whose value rose by one a day from 2026-03-01. */
function track(key: MilestoneKey, days: number, from = 0): MilestoneTrack {
  const start = Date.parse("2026-03-01T00:00:00Z");
  return buildTrack(
    key,
    Array.from({ length: days }, (_, index) => ({
      date: new Date(start + index * 86_400_000).toISOString().slice(0, 10),
      value: from + index,
    })),
  );
}

describe("shortLevel", () => {
  it("fits a level into a medal", () => {
    expect(
      [1, 100, 1000, 2500, 10000, 100000, 1000000].map((value) =>
        shortLevel(value),
      ),
    ).toEqual(["1", "100", "1k", "2,5k", "10k", "100k", "1M"]);
  });
});

describe("milestoneTile", () => {
  it("shows the value, the next level and what is missing", () => {
    const tile = milestoneTile(track("clicks", 413), germanT);
    expect(tile).toEqual({
      value: "412",
      unit: "von 500",
      note: "noch 88",
      meter: 82,
    });
  });

  it("shows a dash and no meter without a data source", () => {
    expect(milestoneTile(buildTrack("top10", null), germanT)).toEqual({
      value: "–",
      meter: null,
    });
  });

  it("shows only the value and a full meter once every level is reached", () => {
    const top = MILESTONE_LADDERS.measures.at(-1)!;
    expect(milestoneTile(track("measures", 3, top), germanT)).toEqual({
      value: "102",
      meter: 100,
    });
  });

  it("starts at zero percent with a value of zero", () => {
    expect(milestoneTile(track("measures", 1), germanT)).toMatchObject({
      value: "0",
      unit: "von 1",
      note: "noch 1",
      meter: 0,
    });
  });
});

describe("firstOpenKey", () => {
  it("is the first track with data, or none", () => {
    const tracks = [
      buildTrack("clicks", null),
      track("impressions", 3),
      track("top10", 3),
    ];
    expect(firstOpenKey(tracks)).toBe("impressions");
    expect(firstOpenKey([buildTrack("clicks", null)])).toBeNull();
    expect(
      firstOpenKey([buildTrack("clicks", "pending"), track("top10", 3)]),
    ).toBe("top10");
    expect(firstOpenKey([buildTrack("clicks", "pending")])).toBeNull();
    expect(firstOpenKey([])).toBeNull();
  });
});

describe("milestoneSteps", () => {
  it("marks reached levels with their day, the next with a percent, the rest later", () => {
    const steps = milestoneSteps(track("clicks", 413));
    expect(steps.map((step) => [step.label, step.kind])).toEqual([
      ["100", "done"],
      ["250", "done"],
      ["500", "next"],
      ["1k", "later"],
      ["2,5k", "later"],
      ["5k", "later"],
      ["10k", "later"],
    ]);
    expect(steps[0]!.date).toBe("09.06.2026");
    expect(steps[2]).toMatchObject({ percent: 82, date: "" });
  });

  it("writes short dates for a narrow screen", () => {
    expect(milestoneSteps(track("clicks", 413), "de", true)[0]!.date).toBe(
      "09.06.",
    );
  });

  it("shows later levels only for a track without data", () => {
    const steps = milestoneSteps(buildTrack("top1", null));
    expect(steps.map((step) => step.kind)).toEqual(Array(7).fill("later"));
    expect(steps.every((step) => step.date === "")).toBe(true);
  });

  it("shows later levels only for a track waiting for its first data", () => {
    const steps = milestoneSteps(buildTrack("clicks", "pending"));
    expect(steps.map((step) => step.kind)).toEqual(Array(7).fill("later"));
  });

  it("shows no more than seven levels and scrolls reached ones out", () => {
    const steps = milestoneSteps(track("clicks", 30_001, 0));
    expect(steps).toHaveLength(7);
    expect(steps.map((step) => step.label)).toEqual([
      "1k",
      "2,5k",
      "5k",
      "10k",
      "25k",
      "50k",
      "100k",
    ]);
    expect(steps.find((step) => step.kind === "next")?.label).toBe("50k");
  });
});
