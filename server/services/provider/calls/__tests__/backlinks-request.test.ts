import { describe, expect, it } from "vitest";

import { BACKLINK_PRICES } from "~~/shared/utils/backlink-prices";

import { backlinkEstimate } from "../backlinks-price";
import {
  backlinkFilterCount,
  backlinkTargetString,
  buildBacklinkHistoryRequest,
  buildBacklinkSummaryRequest,
  historyMaxRows,
} from "../backlinks-request";

const target = (
  scope: "url" | "folder" | "domain" | "subdomains",
  path = "",
) => ({
  host: "example.com",
  path,
  scope,
});

describe("backlinkTargetString", () => {
  it("sends a domain without scheme and www, a folder or page as an absolute address", () => {
    expect(backlinkTargetString(target("subdomains"))).toBe("example.com");
    expect(backlinkTargetString(target("domain"))).toBe("example.com");
    expect(backlinkTargetString(target("folder", "/blog/"))).toBe(
      "https://example.com/blog/",
    );
    expect(backlinkTargetString(target("folder", "/blog"))).toBe(
      "https://example.com/blog/",
    );
    expect(backlinkTargetString(target("url", "/blog/post"))).toBe(
      "https://example.com/blog/post",
    );
    expect(backlinkTargetString(target("url", ""))).toBe(
      "https://example.com/",
    );
  });

  it("uses the entered address when the parser provides it (one spot to change)", () => {
    expect(
      backlinkTargetString({
        ...target("url", "/a"),
        address: "http://www.example.com/a",
      }),
    ).toBe("http://www.example.com/a");
  });
});

describe("buildBacklinkSummaryRequest", () => {
  it("hides spam links by a filter on the spam score unless all links are asked for", () => {
    expect(
      buildBacklinkSummaryRequest({
        target: target("subdomains"),
        includeSpam: false,
      }),
    ).toEqual({
      target: "example.com",
      include_subdomains: true,
      backlinks_filters: ["backlink_spam_score", "<", 40],
      rank_scale: "one_hundred",
    });
    const all = buildBacklinkSummaryRequest({
      target: target("subdomains"),
      includeSpam: true,
    });
    expect(all).not.toHaveProperty("backlinks_filters");
  });

  it("uses include_subdomains for the two domain scopes and not for a page or folder", () => {
    const body = (
      scope: "url" | "folder" | "domain" | "subdomains",
      path = "",
    ) =>
      buildBacklinkSummaryRequest({
        target: target(scope, path),
        includeSpam: true,
      });
    expect(body("subdomains").include_subdomains).toBe(true);
    expect(body("domain").include_subdomains).toBe(false);
    expect(body("folder", "/x/")).not.toHaveProperty("include_subdomains");
    expect(body("url", "/x")).not.toHaveProperty("include_subdomains");
  });

  it("builds equal requests for equal questions, so they share a cache row", () => {
    const a = buildBacklinkSummaryRequest({
      target: target("subdomains"),
      includeSpam: false,
    });
    const b = buildBacklinkSummaryRequest({
      target: target("subdomains"),
      includeSpam: false,
    });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("counts the spam filter as one condition, well below the limit", () => {
    expect(backlinkFilterCount(false)).toBe(1);
    expect(backlinkFilterCount(true)).toBe(0);
    expect(BACKLINK_PRICES.maxFilterConditions).toBeGreaterThan(1);
  });
});

describe("buildBacklinkHistoryRequest", () => {
  it("asks for a domain without subdomain option, from the first day of a month", () => {
    expect(
      buildBacklinkHistoryRequest({
        host: " Example.COM ",
        dateFrom: "2026-04-01",
      }),
    ).toEqual({
      target: "example.com",
      date_from: "2026-04-01",
      rank_scale: "one_hundred",
    });
  });

  it("bounds the rows a request can answer with", () => {
    expect(historyMaxRows("2026-04-01", new Date("2027-03-15T00:00:00Z"))).toBe(
      13,
    );
    expect(historyMaxRows("2019-01-01", new Date("2027-03-15T00:00:00Z"))).toBe(
      (2027 - 2019) * 12 + 2 + 1 + 1,
    );
  });
});

describe("backlinkEstimate", () => {
  it("is one task plus every row, the same expected and worst case", () => {
    const estimate = backlinkEstimate(1);
    expect(estimate.expectedUsd).toBe(0.024036);
    expect(estimate.maxUsd).toBe(0.024036);
    expect(estimate.pricesAsOf).toBe(BACKLINK_PRICES.asOf);
    expect(backlinkEstimate(13).maxUsd).toBeCloseTo(0.024 + 13 * 0.000036, 8);
  });
});
