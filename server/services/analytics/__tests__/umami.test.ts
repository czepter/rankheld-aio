import { afterEach, describe, expect, it } from "vitest";

import { createTokenProvider } from "../providers/factory";
import { __setAnalyticsTransportForTests } from "../providers/http";
import { UMAMI_ORGANIC_REFERRER } from "../providers/umami-fields";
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

describe("zones that change their clocks at midnight", () => {
  const dayIn = (timeZone: string, time: number) =>
    new Intl.DateTimeFormat("en-CA", { timeZone }).format(time);

  it.each(["America/Santiago", "America/Havana", "Atlantic/Azores"])(
    "%s: every day starts with its first instant",
    (timeZone) => {
      const wrong: string[] = [];
      for (
        let time = Date.parse("2026-01-01T12:00:00Z");
        time < Date.parse("2027-01-01T00:00:00Z");
        time += 86_400_000
      ) {
        const day = new Date(time).toISOString().slice(0, 10);
        const { startAt, endAt } = dayRangeInZone(day, timeZone);
        if (
          dayIn(timeZone, startAt) !== day ||
          dayIn(timeZone, startAt - 1) >= day ||
          dayIn(timeZone, endAt) !== day ||
          dayIn(timeZone, endAt + 1) <= day
        ) {
          wrong.push(day);
        }
      }
      expect(wrong).toEqual([]);
    },
  );

  it("starts a Santiago day at one o'clock when midnight is skipped", () => {
    expect(iso(dayRangeInZone("2026-09-06", "America/Santiago"))).toEqual([
      "2026-09-06T04:00:00.000Z",
      "2026-09-07T02:59:59.999Z",
    ]);
  });
});

describe("the organic search filter", () => {
  const expression = new RegExp(UMAMI_ORGANIC_REFERRER.slice(3), "i");

  it("matches every search engine, its country domains and subdomains", () => {
    for (const domain of [
      "baidu.com",
      "bing.com",
      "cn.bing.com",
      "duckduckgo.com",
      "ecosia.org",
      "google.com",
      "google.de",
      "google.co.uk",
      "google.com.br",
      "news.google.com",
      "msn.com",
      "search.brave.com",
      "yandex.ru",
      "yandex.com.tr",
    ]) {
      expect([domain, expression.test(domain)]).toEqual([domain, true]);
    }
  });

  it("leaves other referrers out, also ones that only contain a name", () => {
    for (const domain of [
      "example.test",
      "bingXcom",
      "chatgpt.com",
      "notgoogle.de",
      "climbing.com",
      "google.example.test",
      "bing.com.example.test",
      "notsearch.brave.com",
      "myyandex.ru",
    ]) {
      expect([domain, expression.test(domain)]).toEqual([domain, false]);
    }
  });

  it("holds no comma, which would read as a list of values", () => {
    expect(UMAMI_ORGANIC_REFERRER).not.toContain(",");
  });
});

describe("a website that an administrator's key does not find", () => {
  afterEach(() => __setAnalyticsTransportForTests());

  it("is reported as missing, not as a site without visits", async () => {
    __setAnalyticsTransportForTests({
      limiter: async () => ({ allowed: true, resetAt: 0 }),
      fetch: (async (url: string | URL) => ({
        finalStatus: 200,
        headers: new Headers(),
        body: Buffer.from(
          String(url).includes("/stats?")
            ? '{"visits":0,"visitors":0}'
            : "null",
        ),
      })) as never,
    });
    const provider = createTokenProvider({
      provider: "umami",
      baseUrl: "https://umami.example.test",
      token: "key",
      budgetKey: "test",
    });
    const missing = expect.objectContaining({ code: "PROPERTY_NOT_FOUND" });
    await expect(provider.getSite("gone")).rejects.toEqual(missing);
    await expect(
      provider.fetchLandingPages(
        { siteId: "gone", timeZone: "UTC" },
        { from: "2026-12-11", to: "2026-12-11" },
      ),
    ).rejects.toEqual(missing);
  });
});
