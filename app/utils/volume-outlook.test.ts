import { describe, expect, it } from "vitest";

import { volumeOutlook, type MeasuredMonth } from "./volume-outlook";

const nov2025ToOct2026: MeasuredMonth[] = [
  { year: 2025, month: 11, searchVolume: 70 },
  { year: 2025, month: 12, searchVolume: 50 },
  { year: 2026, month: 1, searchVolume: 70 },
  { year: 2026, month: 2, searchVolume: 90 },
  { year: 2026, month: 3, searchVolume: 140 },
  { year: 2026, month: 4, searchVolume: 70 },
  { year: 2026, month: 5, searchVolume: 30 },
  { year: 2026, month: 6, searchVolume: 50 },
  { year: 2026, month: 7, searchVolume: 30 },
  { year: 2026, month: 8, searchVolume: 30 },
  { year: 2026, month: 9, searchVolume: 40 },
  { year: 2026, month: 10, searchVolume: 40 },
];

describe("volumeOutlook", () => {
  it("starts expected months at the current UTC month when measured data lags behind", () => {
    // Regression: on 2026-12-28 with measured data ending in Oct 2026,
    // Nov 2026 is already in the past and must not appear as "Erwartet" or
    // inside "Nächste 3 Monate".
    const outlook = volumeOutlook(
      nov2025ToOct2026,
      new Date("2026-12-28T07:00:00Z"),
    );

    const measured = outlook.months.filter((m) => !m.expected);
    const expected = outlook.months.filter((m) => m.expected);

    expect(measured).toHaveLength(12);
    expect(measured.at(-1)).toMatchObject({ year: 2026, month: 10, value: 40 });

    expect(expected).toHaveLength(12);
    expect(expected[0]).toEqual({
      year: 2026,
      month: 12,
      value: 50,
      expected: true,
    });
    expect(expected.at(-1)).toEqual({
      year: 2027,
      month: 11,
      value: 70,
      expected: true,
    });

    // Dec 2026 (50) + Jan 2027 (70) + Feb 2027 (90)
    expect(outlook.nextThree).toBe(210);
    expect(outlook.peak).toEqual({
      year: 2027,
      month: 3,
      value: 140,
      expected: true,
    });
  });

  it("continues seamlessly from the month after the last measured month when up to date", () => {
    const dec2025ToNov2026: MeasuredMonth[] = [
      ...nov2025ToOct2026.slice(1),
      { year: 2026, month: 11, searchVolume: 80 },
    ];
    const outlook = volumeOutlook(
      dec2025ToNov2026,
      new Date("2026-12-28T07:00:00Z"),
    );
    const expected = outlook.months.filter((m) => m.expected);

    expect(expected[0]).toEqual({
      year: 2026,
      month: 12,
      value: 50,
      expected: true,
    });
    expect(expected.at(-1)).toEqual({
      year: 2027,
      month: 11,
      value: 80,
      expected: true,
    });
    expect(outlook.nextThree).toBe(210);
  });

  it("skips past months for paused keywords whose history ended months ago", () => {
    const outlook = volumeOutlook(
      nov2025ToOct2026,
      new Date("2027-04-15T12:00:00Z"),
    );
    const expected = outlook.months.filter((m) => m.expected);

    expect(expected[0]).toEqual({
      year: 2027,
      month: 4,
      value: 70,
      expected: true,
    });
    expect(expected.at(-1)).toEqual({
      year: 2028,
      month: 3,
      value: 140,
      expected: true,
    });
    // Apr (70) + May (30) + Jun (50)
    expect(outlook.nextThree).toBe(150);
    expect(outlook.peak).toEqual({
      year: 2028,
      month: 3,
      value: 140,
      expected: true,
    });
  });

  it("returns null for unmeasured calendar months when fewer than 12 months are stored", () => {
    const partial: MeasuredMonth[] = [
      { year: 2026, month: 9, searchVolume: 40 },
      { year: 2026, month: 10, searchVolume: 60 },
    ];
    const outlook = volumeOutlook(partial, new Date("2026-12-28T07:00:00Z"));
    const expected = outlook.months.filter((m) => m.expected);

    expect(expected[0]).toEqual({
      year: 2026,
      month: 12,
      value: null,
      expected: true,
    });
    expect(expected.find((m) => m.month === 9)?.value).toBe(40);
    expect(expected.find((m) => m.month === 10)?.value).toBe(60);
    expect(outlook.nextThree).toBeNull();
    expect(outlook.peak).toEqual({
      year: 2027,
      month: 10,
      value: 60,
      expected: true,
    });
  });
});
