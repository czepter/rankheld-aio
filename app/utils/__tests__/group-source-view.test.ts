import { describe, expect, it } from "vitest";

import type { BingGroupRow } from "~~/shared/types/bing";
import {
  bingGroupCells,
  bingGroupFacts,
  bingNotice,
  groupsView,
  hasBingNumbers,
} from "../group-source-view";
import { mergeGroupRows } from "../search-performance-merge";

const members = (matched: number, total: number) => `${matched}/${total}`;

const row = (over: Partial<BingGroupRow> = {}): BingGroupRow => ({
  groupId: "g1",
  name: "Fotostudio",
  clicks: 21,
  impressions: 540,
  ctr: 3.89,
  position: 2.8,
  matchedMembers: 3,
  totalMembers: 5,
  ...over,
});

describe("groupsView", () => {
  it("is today's page when Bing is not asked for", () => {
    expect(
      groupsView({
        includeGoogle: true,
        includeBing: false,
        bingUsable: false,
      }),
    ).toBe("google");
  });

  it("shows both sources side by side", () => {
    expect(
      groupsView({ includeGoogle: true, includeBing: true, bingUsable: true }),
    ).toBe("all");
  });

  it("shows Bing alone only while Bing is usable", () => {
    expect(
      groupsView({ includeGoogle: false, includeBing: true, bingUsable: true }),
    ).toBe("bing");
  });

  it("falls back to the Google view when Bing failed or is hidden", () => {
    expect(
      groupsView({
        includeGoogle: false,
        includeBing: true,
        bingUsable: false,
      }),
    ).toBe("google");
    expect(
      groupsView({ includeGoogle: true, includeBing: true, bingUsable: false }),
    ).toBe("google");
  });
});

describe("bingNotice", () => {
  const usable = { usable: true, reason: null, reauth: false } as const;

  it("says nothing when Bing was not asked, is loading or works", () => {
    expect(
      bingNotice({ includeBing: false, requestFailed: true, outcome: null }),
    ).toBeNull();
    expect(
      bingNotice({ includeBing: true, requestFailed: false, outcome: null }),
    ).toBeNull();
    expect(
      bingNotice({ includeBing: true, requestFailed: false, outcome: usable }),
    ).toBeNull();
  });

  it("names a failed request and a filter Bing cannot honour", () => {
    expect(
      bingNotice({ includeBing: true, requestFailed: true, outcome: null }),
    ).toBe("failed");
    expect(
      bingNotice({
        includeBing: true,
        requestFailed: false,
        outcome: { usable: false, reason: "country_filter" },
      }),
    ).toBe("country");
    expect(
      bingNotice({
        includeBing: true,
        requestFailed: false,
        outcome: { usable: false, reason: "brand_filter" },
      }),
    ).toBe("brand");
  });
});

describe("bingGroupCells", () => {
  it("formats the figures of a group Bing knows", () => {
    const cells = bingGroupCells(row(), "de", members);
    expect(cells).toMatchObject({
      clicks: "21",
      impressions: "540",
      position: "2,8",
      members: "3/5",
      clicksSort: 21,
    });
    expect(cells.ctr).toContain("3,89");
  });

  it("shows dashes, never zeros, for a group without a Bing member row", () => {
    const empty = row({
      clicks: 0,
      impressions: 0,
      ctr: 0,
      position: null,
      matchedMembers: 0,
    });
    const cells = bingGroupCells(empty, "de", members);
    expect(hasBingNumbers(empty)).toBe(false);
    expect([
      cells.clicks,
      cells.impressions,
      cells.ctr,
      cells.position,
    ]).toEqual(["—", "—", "—", "—"]);
    expect(cells.clicksSort).toBeNull();
    expect(cells.members).toBe("0/5");
  });

  it("shows dashes when there is no Bing row at all", () => {
    const cells = bingGroupCells(null, "de", members);
    expect(cells.clicks).toBe("—");
    expect(cells.members).toBe("—");
    expect(cells.clicksSort).toBeNull();
  });

  it("sorts a missing position as null, which the table puts last", () => {
    const missing = bingGroupCells(row({ position: null }), "de", members);
    const known = bingGroupCells(row({ position: 12 }), "de", members);
    expect(missing.positionSort).toBeNull();
    expect(known.positionSort).toBe(12);
  });
});

describe("bingGroupFacts", () => {
  const labels = {
    clicks: "Klicks",
    impressions: "Impressionen",
    ctr: "CTR",
    position: "Ø Position",
    members: "Mitglieder",
  };

  it("lists the figures and the member count", () => {
    const facts = bingGroupFacts(row(), labels, "de", members);
    expect(facts.map((fact) => fact.key)).toEqual([
      "clicks",
      "impressions",
      "ctr",
      "position",
      "members",
    ]);
  });

  it("lists only the members when none of them has a Bing row", () => {
    const facts = bingGroupFacts(
      row({ matchedMembers: 0, clicks: 0 }),
      labels,
      "de",
      members,
    );
    expect(facts).toEqual([
      { key: "members", label: "Mitglieder", value: "0/5" },
    ]);
  });

  it("lists nothing without a row", () => {
    expect(bingGroupFacts(null, labels, "de", members)).toEqual([]);
  });
});

describe("joining Google groups with Bing group rows", () => {
  it("keeps every Google group and leaves the Bing side empty when missing", () => {
    const merged = mergeGroupRows(
      [
        { id: "g1", name: "Fotostudio" },
        { id: "g2", name: "Hochzeit" },
      ],
      [row()],
    );
    expect(merged.map((entry) => [entry.key, !!entry.bing])).toEqual([
      ["g1", true],
      ["g2", false],
    ]);
  });
});
