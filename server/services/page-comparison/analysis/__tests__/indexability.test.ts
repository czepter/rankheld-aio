import { describe, expect, it } from "vitest";

import { assessIndexability } from "../indexability";

const base = {
  httpStatus: 200,
  noindex: false,
  xRobotsTag: null,
  metaRobots: null,
  canonicalHtml: null,
  canonicalHeader: null,
  finalUrl: "https://www.fotograf-beispiel.de/seite/",
};

describe("assessIndexability", () => {
  it("accepts a plain 200", () => {
    expect(assessIndexability(base)).toEqual({ indexable: true, reasons: [] });
  });

  it("refuses non-2xx", () => {
    expect(assessIndexability({ ...base, httpStatus: 404 }).reasons).toEqual([
      "http_status",
    ]);
    expect(assessIndexability({ ...base, httpStatus: 301 }).indexable).toBe(
      false,
    );
  });

  it("reads noindex from the meta tag and from the header", () => {
    expect(
      assessIndexability({
        ...base,
        noindex: true,
        metaRobots: "noindex, follow",
      }).reasons,
    ).toEqual(["noindex_meta"]);
    expect(
      assessIndexability({ ...base, noindex: true, xRobotsTag: "noindex" })
        .reasons,
    ).toEqual(["noindex_header"]);
    expect(
      assessIndexability({ ...base, xRobotsTag: "bingbot: noindex" }).indexable,
    ).toBe(true);
  });

  it("accepts a canonical to itself, with www and a trailing slash difference", () => {
    for (const canonicalHtml of [
      "https://www.fotograf-beispiel.de/seite/",
      "https://www.fotograf-beispiel.de/seite",
      "https://fotograf-beispiel.de/seite/",
    ]) {
      expect(assessIndexability({ ...base, canonicalHtml }).indexable).toBe(
        true,
      );
    }
  });

  it("flags a canonical elsewhere, also on another host and in the header", () => {
    expect(
      assessIndexability({
        ...base,
        canonicalHtml: "https://www.fotograf-beispiel.de/andere",
      }).reasons,
    ).toEqual(["canonical_elsewhere"]);
    expect(
      assessIndexability({
        ...base,
        canonicalHtml: "https://anderer-host.example/seite/",
      }).indexable,
    ).toBe(false);
    expect(
      assessIndexability({
        ...base,
        canonicalHeader: "https://www.fotograf-beispiel.de/x",
      }).reasons,
    ).toEqual(["canonical_elsewhere"]);
  });

  it("lists every reason", () => {
    expect(
      assessIndexability({
        ...base,
        httpStatus: 200,
        noindex: true,
        metaRobots: "noindex",
        xRobotsTag: "none",
        canonicalHtml: "https://x.example/",
      }).reasons,
    ).toEqual(["noindex_meta", "noindex_header", "canonical_elsewhere"]);
  });
});
