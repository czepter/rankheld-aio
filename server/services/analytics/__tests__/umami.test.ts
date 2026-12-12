import { describe, expect, it } from "vitest";

import {
  UMAMI_ORGANIC_REFERRER,
  UMAMI_SEARCH_DOMAINS,
} from "../providers/umami-fields";
import { dayRangeInZone } from "../providers/windows";

const iso = ({ startAt, endAt }: { startAt: number; endAt: number }) => [
  new Date(startAt).toISOString(),
  new Date(endAt).toISOString(),
];

describe("a day in the website's time zone", () => {
  it("runs from local midnight to local midnight", () => {
    expect(iso(dayRangeInZone("2026-06-15", "Europe/Berlin"))).toEqual([
      "2026-06-14T22:00:00.000Z",
      "2026-06-15T21:59:59.999Z",
    ]);
    expect(iso(dayRangeInZone("2026-06-15", "UTC"))).toEqual([
      "2026-06-15T00:00:00.000Z",
      "2026-06-15T23:59:59.999Z",
    ]);
  });

  it("is 23 or 25 hours long when the clock changes", () => {
    const hours = (day: string) => {
      const { startAt, endAt } = dayRangeInZone(day, "Europe/Berlin");
      return (endAt + 1 - startAt) / 3_600_000;
    };
    expect(hours("2026-03-29")).toBe(23);
    expect(hours("2026-10-25")).toBe(25);
    expect(hours("2026-10-26")).toBe(24);
  });
});

describe("the organic search filter", () => {
  const expression = new RegExp(UMAMI_ORGANIC_REFERRER.slice(3), "i");

  it("matches every listed search engine and country domain", () => {
    for (const domain of [...UMAMI_SEARCH_DOMAINS, "google.de", "yandex.ru"]) {
      expect(expression.test(domain)).toBe(true);
    }
  });

  it("leaves other referrers out", () => {
    for (const domain of ["example.test", "bingXcom", "chatgpt.com"]) {
      expect(expression.test(domain)).toBe(false);
    }
  });
});
