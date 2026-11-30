import { describe, expect, it } from "vitest";
import {
  canonicalTarget,
  pageIndexability,
  redirectTargets,
  statusCodeKind,
  type PageStatus,
} from "./page-detail-model";

const status: PageStatus = {
  statusCode: 200,
  redirectChain: [],
  finalUrl: "https://a.de/x/",
  canonicalUrl: "https://a.de/x",
  metaRobots: "index, follow",
  robotsBlocked: false,
};

describe("page index state", () => {
  it("decides indexability from status, robots.txt and meta robots", () => {
    expect(pageIndexability(status)).toBe("index");
    expect(pageIndexability({ ...status, statusCode: 503 })).toBe("noindex");
    expect(pageIndexability({ ...status, metaRobots: "NoIndex" })).toBe(
      "noindex",
    );
    expect(pageIndexability({ ...status, robotsBlocked: null })).toBe(
      "unknown",
    );
    expect(pageIndexability(null)).toBe("unknown");
  });

  it("lists redirect targets only when the page forwards", () => {
    expect(redirectTargets(status, "https://a.de/x")).toEqual([]);
    expect(
      redirectTargets(
        {
          ...status,
          redirectChain: ["https://a.de/y"],
          finalUrl: "https://a.de/z",
        },
        "https://a.de/x",
      ),
    ).toEqual(["https://a.de/y", "https://a.de/z"]);
  });

  it("tells a self-canonical page from one pointing elsewhere", () => {
    expect(canonicalTarget(status, "https://a.de/x/")).toEqual({ self: true });
    expect(canonicalTarget(status, "https://a.de/y")).toEqual({
      self: false,
      url: "a.de/x",
    });
    expect(
      canonicalTarget({ ...status, canonicalUrl: null }, "https://a.de/y"),
    ).toBeNull();
  });

  it("names the kind of a status code", () => {
    expect([200, 301, 404, null].map(statusCodeKind)).toEqual([
      "ok",
      "redirect",
      "error",
      "unknown",
    ]);
  });
});
