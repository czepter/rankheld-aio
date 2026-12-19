import { describe, expect, it } from "vitest";
import type { BingCrawlSummary } from "~~/shared/types/bing";
import {
  bingCrawlTiles,
  bingIssueLabel,
  bingPercentDelta,
  bingPointDelta,
  bingQuotaView,
  bingReadOutcome,
  bingWeeksRange,
  bingWeeksState,
  crawlStatusSegments,
  formatBingCtr,
  formatBingPosition,
} from "../bing-section";

const crawl = (patch: Partial<BingCrawlSummary> = {}): BingCrawlSummary => ({
  date: "2026-12-18",
  crawledPages: 1318,
  crawlErrors: 7,
  inIndex: 1202,
  inLinks: 300,
  code2xx: 1200,
  code301: 40,
  code302: 0,
  code4xx: 5,
  code5xx: null,
  allOtherCodes: 2,
  blockedByRobotsTxt: 3,
  containsMalware: 0,
  ...patch,
});

describe("bingReadOutcome", () => {
  it("is unusable without a site", () => {
    expect(bingReadOutcome({ connected: false })).toEqual({
      usable: false,
      reason: "not-connected",
    });
    expect(bingReadOutcome(null).usable).toBe(false);
  });

  it("names the filter Bing cannot honour", () => {
    expect(
      bingReadOutcome({
        connected: true,
        reauthRequired: false,
        bingExcludedReason: "country_filter",
      }),
    ).toEqual({ usable: false, reason: "country_filter" });
  });

  it("serves stored data under a reconnect banner", () => {
    expect(
      bingReadOutcome({
        connected: true,
        reauthRequired: true,
        bingExcludedReason: null,
      }),
    ).toEqual({ usable: true, reason: null, reauth: true });
  });
});

describe("bing weeks", () => {
  it("formats the whole-week period", () => {
    const weeks = { from: "2026-10-12", to: "2026-12-06", droppedPartial: 2 };
    expect(bingWeeksRange(weeks, "de")).toEqual({
      from: "12.10.",
      to: "6.12.",
    });
    expect(bingWeeksState(weeks)).toBe("ok");
  });

  it("has no range and reads as none without a whole week", () => {
    const weeks = { from: null, to: null, droppedPartial: 1 };
    expect(bingWeeksRange(weeks)).toBeNull();
    expect(bingWeeksState(weeks)).toBe("none");
  });
});

describe("formatting", () => {
  it("shows a dash for what Bing did not send", () => {
    expect(formatBingPosition(null)).toBe("—");
    expect(formatBingCtr(null)).toBe("—");
    expect(formatBingPosition(11.94)).toBe("11,9");
    expect(formatBingCtr(0.02)).toBe("2,0");
  });

  it("toned deltas", () => {
    expect(bingPercentDelta(8)).toEqual({ text: "+8 %", tone: "better" });
    expect(bingPercentDelta(-3)?.tone).toBe("worse");
    expect(bingPercentDelta(0)?.text).toBe("±0 %");
    expect(bingPercentDelta(null)).toBeNull();
    expect(bingPointDelta(0)).toEqual({ text: "±0", tone: "neutral" });
    expect(bingPointDelta(0.3)?.tone).toBe("better");
  });
});

describe("crawl", () => {
  it("builds the four tiles, a dash for an empty one", () => {
    const tiles = bingCrawlTiles(crawl({ inLinks: null }), 342);
    expect(tiles.map((tile) => tile.value)).toEqual([
      "1.318",
      "1.202",
      "7",
      "342",
    ]);
    expect(bingCrawlTiles(null, null).every((tile) => tile.value === "—")).toBe(
      true,
    );
  });

  it("leaves empty status codes out of the bar", () => {
    expect(crawlStatusSegments(crawl()).map((segment) => segment.key)).toEqual([
      "code2xx",
      "code301",
      "code4xx",
      "other",
    ]);
    expect(crawlStatusSegments(null)).toEqual([]);
  });

  it("names an unknown flag with its bit", () => {
    const t = (key: string) => (key.endsWith("unknown") ? "unbekannt" : key);
    expect(bingIssueLabel({ bit: 64, key: "unknown" }, t)).toBe(
      "unbekannt (64)",
    );
    expect(bingIssueLabel({ bit: 1, key: "redirect301" }, t)).toBe(
      "bing.crawl.issueFlags.redirect301",
    );
  });
});

describe("bingQuotaView", () => {
  const quota = {
    remaining: 7500,
    limit: 10000,
    monthlyRemaining: null,
    submittedToday: 2500,
    resetsAt: "2026-12-20T00:00:00.000Z",
    canSubmit: true,
  };

  it("shows what is left, the limit and the share used", () => {
    const view = bingQuotaView(quota);
    expect(view.remaining).toBe("7.500");
    expect(view.limit).toEqual({ count: "10.000" });
    expect(view.used).toBe(0.25);
    expect(view.exhausted).toBe(false);
  });

  it("copes with no limit, no answer and an empty quota", () => {
    expect(bingQuotaView({ ...quota, limit: null }).used).toBeNull();
    expect(bingQuotaView(null).remaining).toBe("—");
    expect(bingQuotaView({ ...quota, remaining: 0 }).exhausted).toBe(true);
  });
});
