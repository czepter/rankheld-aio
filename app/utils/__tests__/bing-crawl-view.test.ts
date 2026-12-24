import { describe, expect, it } from "vitest";
import type {
  BingCrawlData,
  BingCrawlSummary,
  BingLinkCountRow,
} from "~~/shared/types/bing";
import {
  crawlStrip,
  issuesLastWeek,
  bingPagePath,
  skippedByReason,
  snapshotChange,
  strongestPage,
  submissionTone,
  submitErrorKey,
  submitFailure,
  submitLines,
} from "../bing-crawl-view";

const day = (patch: Partial<BingCrawlSummary> = {}): BingCrawlSummary => ({
  date: "2026-12-18",
  crawledPages: 1000,
  crawlErrors: 9,
  inIndex: 1000,
  inLinks: null,
  code2xx: null,
  code301: null,
  code302: null,
  code4xx: null,
  code5xx: null,
  allOtherCodes: null,
  blockedByRobotsTxt: 12,
  containsMalware: null,
  ...patch,
});

const data = (patch: Partial<BingCrawlData> = {}): BingCrawlData => ({
  latest: day({
    crawledPages: 1020,
    inIndex: 1006,
    crawlErrors: 7,
    blockedByRobotsTxt: 12,
  }),
  series: [day(), day({ date: "2026-12-18", crawledPages: 1020 })],
  issues: { capturedOn: null, total: 0, byHttpCode: [], history: [] },
  links: {
    capturedOn: "2026-12-19",
    total: 342,
    series: [
      { capturedOn: "2026-11-21", total: 331, pages: 61 },
      { capturedOn: "2026-12-19", total: 342, pages: 64 },
    ],
  },
  ...patch,
});

const label = (key: string) => key;

describe("crawlStrip", () => {
  it("shows the newest day and its change against the start of the period", () => {
    const strip = crawlStrip(data(), label);
    const byKey = Object.fromEntries(strip.map((kpi) => [kpi.key, kpi]));

    expect(strip.map((kpi) => kpi.key)).toEqual([
      "crawledPages",
      "inIndex",
      "crawlErrors",
      "blocked",
      "inLinks",
    ]);
    expect(byKey.crawledPages).toMatchObject({
      value: "1.020",
      change: "+2 %",
      tone: "better",
    });
    expect(byKey.inIndex).toMatchObject({ value: "1.006", change: "+0,6 %" });
    expect(byKey.crawlErrors).toMatchObject({
      value: "7",
      change: "-2",
      tone: "better",
    });
    expect(byKey.blocked).toMatchObject({
      value: "12",
      change: "±0",
      tone: "neutral",
    });
    expect(byKey.inLinks).toMatchObject({ value: "342", change: "+11" });
  });

  it("reads more errors as worse", () => {
    const strip = crawlStrip(
      data({
        latest: day({ crawlErrors: 12 }),
        series: [day({ crawlErrors: 9 }), day({ crawlErrors: 12 })],
      }),
      label,
    );
    expect(strip.find((kpi) => kpi.key === "crawlErrors")).toMatchObject({
      change: "+3",
      tone: "worse",
    });
  });

  it("has no change while the period holds one day, and dashes for missing values", () => {
    const strip = crawlStrip(
      data({
        latest: null,
        series: [day()],
        links: { capturedOn: null, total: null, series: [] },
      }),
      label,
    );
    expect(strip.every((kpi) => kpi.change === null)).toBe(true);
    expect(strip.every((kpi) => kpi.value === "—")).toBe(true);
  });
});

describe("issuesLastWeek", () => {
  const history = [
    { capturedOn: "2026-12-12", count: 9 },
    { capturedOn: "2026-12-19", count: 7 },
  ];
  it("finds the snapshot seven days before", () => {
    expect(issuesLastWeek(history, "2026-12-19")).toBe(9);
  });
  it("is null without that day or without a snapshot", () => {
    expect(issuesLastWeek(history, "2026-12-20")).toBeNull();
    expect(issuesLastWeek(history, null)).toBeNull();
  });
});

describe("bingPagePath", () => {
  it("keeps path and query of an address", () => {
    expect(bingPagePath("https://www.beispiel-studio.de/preise?stand=2024")).toBe(
      "/preise?stand=2024",
    );
    expect(bingPagePath("https://www.beispiel-studio.de")).toBe("/");
  });
  it("leaves something that is not an address alone", () => {
    expect(bingPagePath("preise")).toBe("preise");
  });
});

describe("backlink figures", () => {
  const rows: BingLinkCountRow[] = [
    {
      url: "https://www.beispiel-studio.de/fotostudio",
      linkCount: 58,
      pageId: null,
    },
    { url: "https://www.beispiel-studio.de/", linkCount: 29, pageId: null },
  ];
  it("names the strongest page by its path", () => {
    expect(strongestPage(rows)).toEqual({ path: "/fotostudio", count: 58 });
    expect(strongestPage([])).toBeNull();
  });
  it("compares the last two snapshots", () => {
    const series = [
      { capturedOn: "2026-12-12", total: 331, pages: 61 },
      { capturedOn: "2026-12-19", total: 342, pages: 64 },
    ];
    expect(snapshotChange(series, "total")).toEqual({
      text: "+11",
      tone: "better",
    });
    expect(snapshotChange(series, "pages")).toEqual({
      text: "+3",
      tone: "better",
    });
    expect(snapshotChange(series.slice(1), "total")).toBeNull();
  });
});

describe("submission helpers", () => {
  it("splits the textarea into trimmed non-empty lines", () => {
    expect(submitLines(" https://a.de/x \r\n\n  \nhttps://a.de/y")).toEqual([
      "https://a.de/x",
      "https://a.de/y",
    ]);
  });

  it("counts skipped URLs per reason in a fixed order", () => {
    const rows = skippedByReason([
      { url: "u1", reason: "duplicate" },
      { url: "u2", reason: "other_host" },
      { url: "u3", reason: "duplicate" },
      { url: "u4", reason: "something_else" },
    ]);
    expect(rows.map((row) => [row.reason, row.count])).toEqual([
      ["other_host", 1],
      ["duplicate", 2],
    ]);
  });

  it("words a failure by its code, then by its status", () => {
    expect(submitErrorKey(409, "bing_quota_exceeded")).toBe(
      "bing.submit.errors.quotaExceeded",
    );
    expect(submitErrorKey(403, "bing_permission_denied")).toBe(
      "bing.submit.errors.noWrite",
    );
    expect(submitErrorKey(409, "bing_reauth_required")).toBe(
      "bing.submit.errors.reauth",
    );
    expect(submitErrorKey(429, null)).toBe("bing.submit.errors.rateLimited");
    expect(submitErrorKey(500, null)).toBe("bing.submit.errors.failed");
  });

  it("reads the code from either place a client puts it", () => {
    expect(
      submitFailure({ statusCode: 409, data: { statusMessage: "bing_x" } }),
    ).toEqual({ status: 409, code: "bing_x" });
    expect(submitFailure({ statusCode: 429, statusMessage: "slow" })).toEqual({
      status: 429,
      code: "slow",
    });
    expect(submitFailure(null)).toEqual({ status: null, code: null });
  });

  it("colours only an accepted submission green", () => {
    expect(submissionTone("sent")).toBe("ok");
    expect(submissionTone("quota_exceeded")).toBe("warn");
    expect(submissionTone("rejected")).toBe("bad");
    expect(submissionTone("error")).toBe("bad");
  });
});
