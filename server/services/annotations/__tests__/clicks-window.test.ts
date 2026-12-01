import { describe, expect, it } from "vitest";

import { buildClicksWindow } from "#server/services/annotations/clicks-window";
import { shiftIsoDate } from "#server/services/annotations/window";

const NOTE = "2026-06-20";
/** A day relative to the note. */
const day = (offset: number) => shiftIsoDate(NOTE, offset);

/** Stored days from `first` to `last` (offsets), without the given offsets. */
function stored(
  first: number,
  last: number,
  options: {
    clicks?: (offset: number) => number;
    without?: number[];
  } = {},
) {
  const days = new Map<string, number>();
  for (let offset = first; offset <= last; offset += 1) {
    if (options.without?.includes(offset)) continue;
    days.set(day(offset), options.clicks?.(offset) ?? 10);
  }
  return days;
}

/* The edges of both windows carry values of their own, so that a window moved
   by one day changes a sum. */
const edges = (offset: number) => {
  if (offset === -15 || offset === 0 || offset === 15) return 100_000;
  if (offset === -14 || offset === -1) return 100;
  if (offset === 1 || offset === 14) return 200;
  return offset < 0 ? 10 : 20;
};

describe("the clicks window of a note", () => {
  it("sums D−14..D−1 and D+1..D+14 without the note's day", () => {
    expect(buildClicksWindow(NOTE, stored(-15, 17, { clicks: edges }))).toEqual(
      {
        status: "complete",
        before: 12 * 10 + 200,
        after: 12 * 20 + 400,
        deltaPercent: 100,
        beforeDaysWithData: 14,
        afterDaysWithData: 14,
        afterFinalDays: 14,
        daily: expect.any(Array),
      },
    );
  });

  it("lists all 29 days, a missing one as null and a stored 0 as 0", () => {
    const { daily } = buildClicksWindow(
      NOTE,
      stored(-15, 17, {
        clicks: (offset) => (offset === 2 ? 0 : 5),
        without: [3],
      }),
    );

    expect(daily).toHaveLength(29);
    expect(daily[0]).toEqual({ date: day(-14), clicks: 5 });
    /* The note's own day is drawn, though it is in neither sum. */
    expect(daily[14]).toEqual({ date: NOTE, clicks: 5 });
    expect(daily[16]).toEqual({ date: day(2), clicks: 0 });
    expect(daily[17]).toEqual({ date: day(3), clicks: null });
    expect(daily[28]).toEqual({ date: day(14), clicks: 5 });
  });

  it("has no days to draw without data", () => {
    expect(buildClicksWindow(NOTE, stored(30, 40)).daily).toEqual([]);
    expect(buildClicksWindow(NOTE, new Map()).daily).toEqual([]);
  });

  it("needs three newer days behind the last day of the window", () => {
    /* Newest D+17: the last final day is D+14. */
    expect(buildClicksWindow(NOTE, stored(-14, 17)).status).toBe("complete");

    /* Newest D+16: D+14 is still preliminary, so the window is partial. */
    expect(buildClicksWindow(NOTE, stored(-14, 16))).toEqual({
      status: "partial",
      before: 130,
      after: 130,
      deltaPercent: 0,
      beforeDaysWithData: 14,
      afterDaysWithData: 14,
      afterFinalDays: 13,
      daily: expect.any(Array),
    });
  });

  describe("a window that is not complete yet", () => {
    /* Newest D+N+3: D+1..D+N are final. Clicks double after the note. */
    const doubled = (offset: number) => (offset < 0 ? 10 : 20);
    const open = (finalDays: number) =>
      buildClicksWindow(NOTE, stored(-14, finalDays + 3, { clicks: doubled }));

    it.each([3, 5, 13])(
      "compares %i final days with as many days before the note",
      (finalDays) => {
        expect(open(finalDays)).toMatchObject({
          status: "partial",
          before: finalDays * 10,
          after: finalDays * 20,
          deltaPercent: 100,
          afterFinalDays: finalDays,
        });
      },
    );

    it("gives no value below three final days", () => {
      expect(open(2)).toMatchObject({
        status: "pending",
        after: null,
        deltaPercent: null,
        afterFinalDays: 2,
      });
    });

    it("gives no value when a day of either partial range is missing", () => {
      expect(
        buildClicksWindow(NOTE, stored(-14, 8, { without: [-2] })).status,
      ).not.toBe("partial");
      expect(
        buildClicksWindow(NOTE, stored(-14, 8, { without: [2] })).status,
      ).not.toBe("partial");
    });

    it("gives no percentage without clicks before the note", () => {
      expect(
        buildClicksWindow(
          NOTE,
          stored(-14, 8, { clicks: (o) => (o < 0 ? 0 : 1) }),
        ),
      ).toMatchObject({ status: "partial", deltaPercent: null });
    });
  });

  it("is incomplete with one missing day on either side", () => {
    const beforeGap = buildClicksWindow(
      NOTE,
      stored(-14, 17, { without: [-7] }),
    );
    expect(beforeGap).toMatchObject({
      status: "incomplete",
      before: null,
      after: null,
      deltaPercent: null,
      beforeDaysWithData: 13,
      afterDaysWithData: 14,
    });

    const afterGap = buildClicksWindow(NOTE, stored(-14, 17, { without: [7] }));
    expect(afterGap).toMatchObject({
      status: "incomplete",
      before: 140,
      after: null,
      deltaPercent: null,
      beforeDaysWithData: 14,
      afterDaysWithData: 13,
    });
  });

  it("is incomplete, not pending, once a final day before the note is missing", () => {
    expect(
      buildClicksWindow(NOTE, stored(-14, 8, { without: [-3] })).status,
    ).toBe("incomplete");
  });

  it("counts the final days after the note", () => {
    /* Newest D+3: nothing after the note is final. */
    expect(buildClicksWindow(NOTE, stored(-14, 3))).toMatchObject({
      status: "pending",
      afterFinalDays: 0,
      afterDaysWithData: 3,
    });
    expect(buildClicksWindow(NOTE, stored(-14, 4))).toMatchObject({
      status: "pending",
      afterFinalDays: 1,
    });
  });

  it("stays pending for a recent note that only the data lag keeps open", () => {
    /* The newest stored day is before the note. */
    expect(buildClicksWindow(NOTE, stored(-20, -3))).toMatchObject({
      status: "pending",
      before: null,
      after: null,
      beforeDaysWithData: 12,
      afterDaysWithData: 0,
      afterFinalDays: 0,
    });
  });

  it("gives no sum before the note while its last day is preliminary", () => {
    /* All 14 days are stored, but D−1 is the newest one. */
    expect(buildClicksWindow(NOTE, stored(-14, -1))).toMatchObject({
      status: "pending",
      before: null,
      beforeDaysWithData: 14,
    });
  });

  it("is pending for a note in the future", () => {
    expect(buildClicksWindow(day(60), stored(-14, 17))).toMatchObject({
      status: "pending",
      before: null,
      after: null,
    });
  });

  it("gives no percentage without clicks before", () => {
    expect(
      buildClicksWindow(
        NOTE,
        stored(-14, 17, { clicks: (offset) => (offset < 0 ? 0 : 1) }),
      ),
    ).toMatchObject({
      status: "complete",
      before: 0,
      after: 14,
      deltaPercent: null,
    });
  });

  it("counts stored zeros as days", () => {
    expect(
      buildClicksWindow(NOTE, stored(-14, 17, { clicks: () => 0 })),
    ).toMatchObject({
      status: "complete",
      before: 0,
      after: 0,
      deltaPercent: null,
      beforeDaysWithData: 14,
      afterDaysWithData: 14,
    });
  });

  it("rounds a tiny drop to 0, not to -0", () => {
    const result = buildClicksWindow(
      NOTE,
      stored(-14, 17, {
        clicks: (offset) => (offset === 1 ? 999 : 1000),
      }),
    );
    expect(result.deltaPercent).toBe(0);
  });

  it("says no data when both windows are empty and the data is newer", () => {
    expect(buildClicksWindow(NOTE, stored(30, 40))).toMatchObject({
      status: "no-data",
      before: null,
      after: null,
    });
  });

  it("tells no stored rows apart from no property", () => {
    expect(buildClicksWindow(NOTE, new Map()).status).toBe("no-data");
    expect(buildClicksWindow(NOTE, null)).toEqual({
      status: "no-property",
      before: null,
      after: null,
      deltaPercent: null,
      beforeDaysWithData: 0,
      afterDaysWithData: 0,
      afterFinalDays: 0,
      daily: [],
    });
  });
});
