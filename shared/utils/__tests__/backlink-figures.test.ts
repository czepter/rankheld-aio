import { describe, expect, it } from "vitest";

import {
  BACKLINK_COUNTED_FIGURE_KEYS,
  BACKLINK_FIGURES,
  BACKLINK_FIGURE_KEYS,
  BACKLINK_SPAM_THRESHOLD,
  figuresForScope,
  scopeFigureKeys,
  scopeHasHistory,
  scopeIsSupported,
} from "../backlink-figures";

const values = {
  backlinks: 1200,
  referringDomains: 80,
  referringPages: 400,
  brokenBacklinks: 0,
  brokenPages: 3,
  rank: 41,
  backlinksSpamScore: 12,
  targetSpamScore: 5,
};

describe("the figure catalogue", () => {
  it("lists the eight figures once and names the four that follow the spam switch", () => {
    expect(BACKLINK_FIGURES.map((f) => f.key)).toEqual([
      ...BACKLINK_FIGURE_KEYS,
    ]);
    expect(new Set(BACKLINK_FIGURE_KEYS).size).toBe(8);
    expect(
      BACKLINK_FIGURES.filter((f) => f.respectsSpamSwitch).map((f) => f.key),
    ).toEqual([
      "backlinks",
      "referringDomains",
      "referringPages",
      "brokenBacklinks",
    ]);
    expect(BACKLINK_COUNTED_FIGURE_KEYS).toHaveLength(4);
    expect(BACKLINK_SPAM_THRESHOLD).toBe(40);
  });

  it("gives every figure a label under research.backlinks.figures", () => {
    for (const figure of BACKLINK_FIGURES) {
      expect(figure.labelKey).toBe(`research.backlinks.figures.${figure.key}`);
    }
  });
});

describe("figuresForScope", () => {
  it("shows all eight for a domain, a real 0 stays 0", () => {
    const { figures, unavailable } = figuresForScope(
      "subdomains",
      values,
      true,
    );
    expect(figures.brokenBacklinks).toBe(0);
    expect(figures.backlinks).toBe(1200);
    expect(unavailable).toEqual([]);
  });

  it("shows the four counted figures for a folder and gives the reason for the rest", () => {
    const { figures, unavailable } = figuresForScope("folder", values, true);
    expect(figures.backlinks).toBe(1200);
    expect(figures.rank).toBeNull();
    expect(figures.targetSpamScore).toBeNull();
    expect(unavailable.map((u) => u.key)).toEqual([
      "brokenPages",
      "rank",
      "backlinksSpamScore",
      "targetSpamScore",
    ]);
    expect(unavailable.every((u) => u.reason === "folder_counted_only")).toBe(
      true,
    );
  });

  it("keeps a figure the provider did not send as null with its own reason, never 0", () => {
    const { figures, unavailable } = figuresForScope(
      "url",
      { ...values, rank: null, targetSpamScore: undefined },
      true,
    );
    expect(figures.rank).toBeNull();
    expect(figures.targetSpamScore).toBeNull();
    expect(unavailable).toEqual([
      { key: "rank", reason: "not_returned" },
      { key: "targetSpamScore", reason: "not_returned" },
    ]);
  });

  it("shows no figure at all when the provider knows no links", () => {
    const { figures, unavailable } = figuresForScope("domain", values, false);
    expect(Object.values(figures).every((v) => v === null)).toBe(true);
    expect(unavailable.every((u) => u.reason === "no_data")).toBe(true);
  });
});

describe("scope rules", () => {
  it("allows the history only for a domain", () => {
    expect(scopeHasHistory("subdomains")).toBe(true);
    expect(scopeHasHistory("domain")).toBe(true);
    expect(scopeHasHistory("folder")).toBe(false);
    expect(scopeHasHistory("url")).toBe(false);
  });

  it("lists the figures of each scope", () => {
    expect(scopeFigureKeys("folder")).toHaveLength(4);
    expect(scopeFigureKeys("url")).toHaveLength(8);
    expect(scopeIsSupported("folder")).toBe(true);
  });
});
