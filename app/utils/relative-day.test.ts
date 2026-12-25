import { describe, expect, it } from "vitest";

import { daysAgo, relativeDayLabel } from "./relative-day";

/*
 * Every case names its time zone, and the function takes none from the
 * machine, so the result is the same on a CI runner in UTC and on a laptop in
 * Berlin. Berlin is UTC+1 in winter and UTC+2 in summer.
 */
const BERLIN = "Europe/Berlin";
const at = (iso: string) => new Date(iso);
const de = (then: string, now: string, zone = BERLIN) =>
  relativeDayLabel(at(then), at(now), zone, "de");
const en = (then: string, now: string, zone = BERLIN) =>
  relativeDayLabel(at(then), at(now), zone, "en");

describe("relativeDayLabel", () => {
  it("reads 'heute' for 05:05 seen at 22:17 on the same day", () => {
    // 05:05 and 22:17 in Berlin on 24 Dec, 17 hours apart.
    expect(de("2026-12-24T04:05:00Z", "2026-12-24T21:17:00Z")).toBe("heute");
  });

  it("reads 'gestern' for the evening before seen the next morning", () => {
    // 21:30 on 23 Dec, seen at 07:00 on 24 Dec: only 9.5 hours apart.
    expect(de("2026-12-23T20:30:00Z", "2026-12-24T06:00:00Z")).toBe("gestern");
  });

  it("switches at local midnight, not 24 hours after the check", () => {
    // 23:59 seen at 23:59 the same minute: still today.
    expect(de("2026-12-24T22:58:00Z", "2026-12-24T22:59:00Z")).toBe("heute");
    // 23:59 seen at 00:01 two minutes later: already yesterday.
    expect(de("2026-12-24T22:59:00Z", "2026-12-24T23:01:00Z")).toBe("gestern");
    // 00:01 seen after 23 hours, still the same day.
    expect(de("2026-12-24T23:01:00Z", "2026-12-25T22:00:00Z")).toBe("heute");
  });

  it("counts older checks in days", () => {
    expect(de("2026-12-22T12:00:00Z", "2026-12-24T12:00:00Z")).toBe(
      "vorgestern",
    );
    expect(de("2026-12-21T12:00:00Z", "2026-12-24T12:00:00Z")).toBe(
      "vor 3 Tagen",
    );
  });

  it("uses the English words on the English page", () => {
    expect(en("2026-12-24T04:05:00Z", "2026-12-24T21:17:00Z")).toBe("today");
    expect(en("2026-12-23T20:30:00Z", "2026-12-24T06:00:00Z")).toBe(
      "yesterday",
    );
    expect(en("2026-12-21T12:00:00Z", "2026-12-24T12:00:00Z")).toBe(
      "3 days ago",
    );
  });

  it("follows the zone it is given, not the machine's", () => {
    const then = "2026-12-24T04:05:00Z";
    const now = "2026-12-24T21:17:00Z";
    // Berlin: 05:05 and 22:17 on the 24th. Los Angeles: 20:05 on the 23rd
    // and 13:17 on the 24th.
    expect(de(then, now, BERLIN)).toBe("heute");
    expect(de(then, now, "America/Los_Angeles")).toBe("gestern");
    expect(de(then, now, "UTC")).toBe("heute");
  });

  describe("daylight saving time", () => {
    it("treats the 23-hour day of the spring change as one day", () => {
      // 29 Mar 2026: clocks go from 02:00 to 03:00. 00:30 CET to 23:30 CEST
      // is 22 hours, the same calendar day.
      expect(de("2026-03-28T23:30:00Z", "2026-03-29T21:30:00Z")).toBe("heute");
      // 12:00 on the 28th to 12:00 CEST on the 29th is 23 hours: yesterday.
      expect(de("2026-03-28T11:00:00Z", "2026-03-29T10:00:00Z")).toBe(
        "gestern",
      );
    });

    it("treats the 25-hour day of the autumn change as one day", () => {
      // 25 Oct 2026: clocks go from 03:00 back to 02:00. 00:30 CEST to 23:59
      // CET is 24.5 hours, still the same calendar day.
      expect(de("2026-10-24T22:30:00Z", "2026-10-25T22:59:00Z")).toBe("heute");
      // 23:30 CEST on the 24th to 23:30 CET on the 25th is 25 hours.
      expect(de("2026-10-24T21:30:00Z", "2026-10-25T22:30:00Z")).toBe(
        "gestern",
      );
    });
  });

  it("never reads 'tomorrow' for a check slightly ahead of the clock", () => {
    expect(de("2026-12-24T23:30:00Z", "2026-12-24T12:00:00Z")).toBe("heute");
    expect(
      daysAgo(at("2026-12-26T12:00:00Z"), at("2026-12-24T12:00:00Z"), BERLIN),
    ).toBe(0);
  });
});
