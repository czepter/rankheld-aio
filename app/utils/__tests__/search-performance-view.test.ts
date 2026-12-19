import { describe, expect, it } from "vitest";
import {
  bingNoticeKey,
  listMode,
  sideCells,
  sideColumns,
} from "../search-performance-view";

describe("which table a list draws", () => {
  const input = { includeGoogle: true, includeBing: true, bingUsable: true };

  it("draws both sources side by side", () => {
    expect(listMode(input)).toBe("all");
  });

  it("draws Google as today without Bing", () => {
    expect(listMode({ ...input, includeBing: false })).toBe("google");
  });

  it("draws Bing alone for the Bing source", () => {
    expect(listMode({ ...input, includeGoogle: false })).toBe("bing");
  });

  it("falls back to Google when Bing is hidden or failed", () => {
    expect(listMode({ ...input, bingUsable: false })).toBe("google");
    expect(
      listMode({ includeGoogle: false, includeBing: true, bingUsable: false }),
    ).toBe("google");
  });
});

describe("a filter Bing cannot honour", () => {
  const hidden = { usable: false, reason: "country_filter" } as const;

  it("leaves the Bing table empty under the Bing source", () => {
    expect(
      listMode({
        includeGoogle: false,
        includeBing: true,
        bingUsable: false,
        bingOutcome: hidden,
      }),
    ).toBe("bing");
  });

  it("falls back to Google next to Google", () => {
    expect(
      listMode({
        includeGoogle: true,
        includeBing: true,
        bingUsable: false,
        bingOutcome: hidden,
      }),
    ).toBe("google");
  });

  it("still falls back to Google when Bing failed", () => {
    expect(
      listMode({
        includeGoogle: false,
        includeBing: true,
        bingUsable: false,
        bingOutcome: { usable: false, reason: "not-connected" },
      }),
    ).toBe("google");
  });
});

describe("why Bing is missing", () => {
  const base = { includeBing: true, requestFailed: false };

  it("says nothing while Bing loads or was not asked", () => {
    expect(bingNoticeKey({ ...base, outcome: null })).toBeNull();
    expect(
      bingNoticeKey({ includeBing: false, requestFailed: true, outcome: null }),
    ).toBeNull();
  });

  it("names a failed request and a filter Bing cannot honour", () => {
    expect(bingNoticeKey({ ...base, requestFailed: true, outcome: null })).toBe(
      "searchPerformance.bingFailed",
    );
    expect(
      bingNoticeKey({
        ...base,
        outcome: { usable: false, reason: "country_filter" },
      }),
    ).toBe("searchPerformance.bingFilterHidden");
    expect(
      bingNoticeKey({
        ...base,
        outcome: { usable: false, reason: "brand_filter" },
      }),
    ).toBe("bing.kpi.brandHidden");
  });
});

describe("the cells of one source", () => {
  const side = { clicks: 1234, impressions: 56_789, ctr: 2.17, position: 4.5 };

  it("formats the figures and keeps the values to sort by", () => {
    expect(sideCells("g", side, "de")).toMatchObject({
      gClicks: "1.234",
      gImpressions: "56.789",
      gPosition: "4,5",
      gClicksSort: 1234,
      gPositionSort: 4.5,
    });
  });

  it("leaves dashes and no value for a source without the row, never 0", () => {
    const cells = sideCells("b", null, "de");

    expect(cells.bClicks).toBe("—");
    expect(cells.bPosition).toBe("—");
    expect(cells.bClicksSort).toBeNull();
    expect(cells.bPositionSort).toBeNull();
  });

  it("keeps an unknown position a dash with a null sort value", () => {
    const cells = sideCells("b", { ...side, position: null }, "de");

    expect(cells.bPosition).toBe("—");
    expect(cells.bPositionSort).toBeNull();
  });

  it("names the four columns of a source under one group", () => {
    const columns = sideColumns("b", "Bing", {
      clicks: "Klicks",
      impressions: "Impr.",
      ctr: "CTR",
      position: "Pos.",
    });

    expect(columns.map((column) => column.key)).toEqual([
      "bClicks",
      "bImpressions",
      "bCtr",
      "bPosition",
    ]);
    expect(columns.every((column) => column.group === "Bing")).toBe(true);
  });
});
