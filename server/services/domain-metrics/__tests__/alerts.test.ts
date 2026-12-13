import { describe, expect, it } from "vitest";

import { isDomainWatchDue } from "~~/shared/utils/domain-metrics";

import { domainAlerts } from "../alerts";

const reading = (over: Partial<Parameters<typeof domainAlerts>[0]> = {}) => ({
  estimatedTraffic: 1000,
  rank: 40,
  lostLinks: [],
  spamLinks: [],
  ...over,
});
const link = (sourceUrl: string) => ({
  sourceUrl,
  targetUrl: "https://example.com/",
  sourceRank: 50,
  spamScore: 0,
});

describe("domainAlerts", () => {
  it("stays quiet without a reading to compare with", () => {
    expect(
      domainAlerts(reading({ spamLinks: [link("https://a.test")] }), undefined),
    ).toEqual([]);
  });

  it("warns of a traffic drop only when it is large in share and in visits", () => {
    const drop = (from: number, to: number) =>
      domainAlerts(
        reading({ estimatedTraffic: to }),
        reading({ estimatedTraffic: from }),
      );
    expect(drop(1000, 800)).toEqual([
      { kind: "traffic_drop", from: 1000, to: 800 },
    ]);
    expect(drop(1000, 810)).toEqual([]);
    expect(drop(100, 60)).toEqual([]);
  });

  it("warns of a rank drop from five points on", () => {
    expect(domainAlerts(reading({ rank: 35 }), reading())).toEqual([
      { kind: "rank_drop", from: 40, to: 35 },
    ]);
    expect(domainAlerts(reading({ rank: 36 }), reading())).toEqual([]);
  });

  it("reports a lost or spam link once", () => {
    const now = reading({
      lostLinks: [link("https://a.test"), link("https://b.test")],
      spamLinks: [link("https://c.test")],
    });
    const before = reading({ lostLinks: [link("https://a.test")] });

    expect(domainAlerts(now, before)).toEqual([
      { kind: "links_lost", links: [link("https://b.test")] },
      { kind: "spam_links", links: [link("https://c.test")] },
    ]);
  });

  it("says nothing about figures that are unknown", () => {
    expect(
      domainAlerts(reading({ estimatedTraffic: null, rank: null }), reading()),
    ).toEqual([]);
  });
});

describe("isDomainWatchDue", () => {
  it("never reads while off and reads at once when switched on", () => {
    expect(isDomainWatchDue("off", null, "2026-12-13")).toBe(false);
    expect(isDomainWatchDue("monthly", null, "2026-12-13")).toBe(true);
  });

  it("waits a week or a month", () => {
    expect(isDomainWatchDue("weekly", "2026-12-07", "2026-12-13")).toBe(false);
    expect(isDomainWatchDue("weekly", "2026-12-06", "2026-12-13")).toBe(true);
    expect(isDomainWatchDue("monthly", "2026-12-01", "2026-12-13")).toBe(false);
  });
});
