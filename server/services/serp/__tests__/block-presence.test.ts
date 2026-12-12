import { describe, expect, it, vi } from "vitest";

import { buildBlockDays, summarizeBlocks } from "../block-presence";

// The summary is pure; its module reaches the DB client through its imports.
vi.mock("#server/db", () => ({ db: {} }));

const identity = {
  domain: "acme.de",
  profileUrls: [],
  businessName: null,
};

const images = (serpKeywordId: number, date: string, domain: string) => ({
  serpKeywordId,
  date,
  features: ["images"],
  featureItems: [
    {
      type: "images",
      rank: 1,
      domain,
      url: null,
      title: null,
      blockRankAbsolute: 1,
      rating: null,
      phone: null,
      cid: null,
    },
  ],
});

describe("summarizeBlocks", () => {
  it("counts the newest day and compares it with the window before", () => {
    const now = buildBlockDays(
      [images(1, "2026-07-02", "acme.de"), images(2, "2026-07-02", "other.de")],
      [],
      identity,
    );
    const before = buildBlockDays(
      [
        images(1, "2026-06-02", "other.de"),
        images(2, "2026-06-02", "other.de"),
      ],
      [],
      identity,
    );

    expect(summarizeBlocks(now, before)).toEqual([
      {
        block: "images",
        shown: 2,
        own: 1,
        unknown: 0,
        delta: 1,
        trend: [1],
        top: { label: "other.de", keywords: 1 },
      },
    ]);
  });

  it("leaves a gap on a day a due keyword delivered nothing", () => {
    const days = buildBlockDays(
      [
        images(1, "2026-07-01", "acme.de"),
        images(2, "2026-07-01", "acme.de"),
        images(1, "2026-07-02", "acme.de"),
      ],
      [{ serpKeywordId: 2, date: "2026-07-02" }],
      identity,
    );
    expect(summarizeBlocks(days, [])[0]).toMatchObject({
      trend: [2, null],
      delta: null,
    });
  });
});
