import { describe, expect, it } from "vitest";

import type { ComparisonCandidatesDto } from "../../shared/types/page-comparison";
import {
  buildStartBody,
  customRivals,
  initialOfListItem,
  initialSelection,
  startDisabledReason,
  toggleRival,
  validateCustomUrl,
} from "./page-comparison-picker";

const serpRow = (rank: number, url: string, preselected = false, own = false) =>
  ({ rank, url, preselected, own }) as ComparisonCandidatesDto["serp"][number];

const candidates = {
  own: {
    options: [
      { url: "https://me.de/a", rank: 19 },
      { url: "https://me.de/b", rank: 30 },
    ],
    defaultUrl: "https://me.de/b",
  },
  serp: [
    serpRow(1, "https://a.de/x", true),
    serpRow(2, "https://b.de/y", true),
    serpRow(3, "https://c.de/z"),
    serpRow(19, "https://me.de/a", false, true),
  ],
  maxRivals: 2,
  dailyCap: { used: 1, max: 10 },
  queueBusy: false,
  running: null,
} as unknown as ComparisonCandidatesDto;

describe("initialSelection", () => {
  it("takes the default own page and the preselected rivals", () => {
    expect(initialSelection(candidates)).toEqual({
      ownUrl: "https://me.de/b",
      rivalUrls: ["https://a.de/x", "https://b.de/y"],
    });
  });

  it("falls back to the first own option", () => {
    const none = {
      ...candidates,
      own: { ...candidates.own, defaultUrl: null },
    };
    expect(initialSelection(none).ownUrl).toBe("https://me.de/a");
    expect(
      initialSelection({ ...none, own: { options: [], defaultUrl: null } })
        .ownUrl,
    ).toBeNull();
  });

  it("prefers a given selection and caps its rivals", () => {
    expect(
      initialSelection(candidates, {
        ownUrl: "https://me.de/a",
        rivalUrls: ["https://c.de/z", "https://x.de/", "https://y.de/"],
      }),
    ).toEqual({
      ownUrl: "https://me.de/a",
      rivalUrls: ["https://c.de/z", "https://x.de/"],
    });
  });

  it("leaves out the own page that could not be read", () => {
    expect(
      initialSelection(candidates, {
        ownUrl: null,
        avoidOwnUrl: "https://me.de/b",
        rivalUrls: ["https://c.de/z"],
      }),
    ).toEqual({ ownUrl: "https://me.de/a", rivalUrls: ["https://c.de/z"] });
    expect(
      initialSelection(
        { ...candidates, own: { options: [], defaultUrl: "https://me.de/b" } },
        { ownUrl: null, avoidOwnUrl: "https://me.de/b", rivalUrls: [] },
      ).ownUrl,
    ).toBeNull();
  });

  it("names the rivals that are not in the SERP list", () => {
    expect(
      customRivals(candidates, {
        ownUrl: null,
        rivalUrls: ["https://a.de/x", "https://x.de/"],
      }),
    ).toEqual(["https://x.de/"]);
  });
});

describe("toggleRival", () => {
  const base = { ownUrl: "https://me.de/a", rivalUrls: [] as string[] };

  it("adds and removes", () => {
    const one = toggleRival(base, "https://a.de/x", 2);
    expect(one.rivalUrls).toEqual(["https://a.de/x"]);
    expect(toggleRival(one, "https://a.de/x/", 2).rivalUrls).toEqual([]);
  });

  it("takes no third rival, but still lets one go", () => {
    const two = { ...base, rivalUrls: ["https://a.de/x", "https://b.de/y"] };
    expect(toggleRival(two, "https://c.de/z", 2)).toBe(two);
    expect(toggleRival(two, "https://b.de/y", 2).rivalUrls).toEqual([
      "https://a.de/x",
    ]);
  });
});

describe("validateCustomUrl", () => {
  const selection = {
    ownUrl: "https://me.de/a",
    rivalUrls: ["https://a.de/x"],
  };

  it("accepts and normalizes an address", () => {
    expect(
      validateCustomUrl(" https://x.de/p?utm_source=n#top ", selection),
    ).toEqual({ ok: true, url: "https://x.de/p" });
  });

  it("rejects what is no http address", () => {
    expect(validateCustomUrl("hallo", selection)).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(validateCustomUrl("ftp://x.de/", selection)).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(validateCustomUrl("", selection)).toEqual({
      ok: false,
      error: "invalid",
    });
  });

  it("rejects the own page and a chosen rival as duplicates", () => {
    expect(validateCustomUrl("https://me.de/a/", selection)).toEqual({
      ok: false,
      error: "duplicate",
    });
    expect(validateCustomUrl("https://www.a.de/x", selection)).toEqual({
      ok: false,
      error: "duplicate",
    });
  });

  it("says when both places are taken", () => {
    expect(
      validateCustomUrl("https://n.de/", {
        ...selection,
        rivalUrls: ["https://a.de/x", "https://b.de/y"],
      }),
    ).toEqual({ ok: false, error: "full" });
  });
});

describe("buildStartBody and startDisabledReason", () => {
  const ready = { ownUrl: "https://me.de/a", rivalUrls: ["https://a.de/x"] };

  it("builds the body only for a complete selection", () => {
    expect(buildStartBody(ready)).toEqual({
      ownUrl: "https://me.de/a",
      rivalUrls: ["https://a.de/x"],
    });
    expect(buildStartBody({ ownUrl: null, rivalUrls: ["u"] })).toBeNull();
    expect(buildStartBody({ ownUrl: "u", rivalUrls: [] })).toBeNull();
  });

  const reason = (
    over: Partial<ComparisonCandidatesDto> = {},
    pending = false,
    selection: { ownUrl: string | null; rivalUrls: string[] } = ready,
  ) =>
    startDisabledReason({
      selection,
      candidates: { ...candidates, ...over },
      pending,
    });

  it("names why Start is off, or allows it", () => {
    expect(reason()).toBeNull();
    expect(reason({}, true)).toBe("pending");
    expect(reason({}, false, { ownUrl: null, rivalUrls: ["x"] })).toBe("noOwn");
    expect(reason({}, false, { ownUrl: "u", rivalUrls: [] })).toBe("noRival");
    expect(reason({ running: { id: "c" } })).toBe("running");
    expect(reason({ dailyCap: { used: 10, max: 10 } })).toBe("dailyCap");
    expect(reason({ queueBusy: true })).toBe("queueBusy");
  });
});

describe("initialOfListItem", () => {
  it("takes the urls of an analysis in slot order", () => {
    expect(
      initialOfListItem({
        pages: [
          { slot: 0, url: "https://me.de/" },
          { slot: 1, url: "https://a.de/" },
          { slot: 2, url: "https://b.de/" },
        ],
      } as never),
    ).toEqual({
      ownUrl: "https://me.de/",
      rivalUrls: ["https://a.de/", "https://b.de/"],
    });
  });
});
