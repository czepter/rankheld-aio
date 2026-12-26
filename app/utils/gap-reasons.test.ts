import { describe, expect, it } from "vitest";
import type { SerpGapReason } from "~~/shared/types/serp-rankings";
import { englishT, germanT } from "../test/locale-t";
import {
  gapDayLabel,
  gapGroups,
  gapReasonText,
  gapStrips,
} from "./gap-reasons";

// RANKH-160: the reason of a day without a value, in the chosen language.

const reason = (
  kind: SerpGapReason["kind"],
  extra: Partial<SerpGapReason> = {},
): SerpGapReason => ({
  kind,
  count: 1,
  checkedDepth: null,
  measuredOn: null,
  of: "own",
  ...extra,
});

describe("a reason as a line", () => {
  it.each([
    [
      reason("shortList", { checkedDepth: 30 }),
      "1 Keyword unbekannt: Liste nur bis Platz 30 geprüft",
      "1 keyword unknown: list checked only to position 30",
    ],
    [
      reason("shortList", { count: 3, checkedDepth: 20 }),
      "3 Keywords unbekannt: Liste nur bis Platz 20 geprüft",
      "3 keywords unknown: list checked only to position 20",
    ],
    [
      reason("shortList"),
      "1 Keyword unbekannt: Liste unvollständig",
      "1 keyword unknown: list incomplete",
    ],
    [
      reason("missed"),
      "1 Keyword unbekannt: Messung ausgeblieben",
      "1 keyword unknown: measurement missed",
    ],
    [
      reason("failed", { count: 2 }),
      "2 Keywords unbekannt: Messung fehlgeschlagen",
      "2 keywords unknown: measurement failed",
    ],
    [
      reason("empty"),
      "1 Keyword unbekannt: leere Antwort",
      "1 keyword unknown: empty response",
    ],
  ])("says %j in German and English", (given, german, english) => {
    expect(gapReasonText(germanT, given, "de")).toBe(german);
    expect(gapReasonText(englishT, given, "en")).toBe(english);
  });

  it("names the day a carried measurement ran on, in the chosen language", () => {
    const carried = reason("failed", { measuredOn: "2026-12-14" });

    expect(gapReasonText(germanT, carried, "de")).toBe(
      "1 Keyword unbekannt: Messung fehlgeschlagen (Messung vom 14.12.)",
    );
    expect(gapReasonText(englishT, carried, "en")).toBe(
      "1 keyword unknown: measurement failed (measured 14/12)",
    );
  });
});

describe("the reasons of one day on a chart", () => {
  const own = {
    name: "own.de",
    own: true,
    reasons: [reason("shortList", { checkedDepth: 30 })],
  };

  it("says the own reasons once, under the own name, before a competitor's", () => {
    const groups = gapGroups(germanT, [
      own,
      {
        name: "rival.de",
        own: false,
        reasons: [reason("shortList", { checkedDepth: 30 })],
      },
      {
        name: "other.de",
        own: false,
        reasons: [
          reason("shortList", { checkedDepth: 30 }),
          reason("missed", { of: "competitor" }),
        ],
      },
    ]);

    expect(groups).toEqual([
      {
        heading: "own.de",
        lines: ["1 Keyword unbekannt: Liste nur bis Platz 30 geprüft"],
      },
      {
        heading: "other.de",
        lines: ["1 Keyword unbekannt: Messung ausgeblieben"],
      },
    ]);
  });

  it("needs no name on a chart of one line", () => {
    expect(gapGroups(englishT, [own], "en")).toEqual([
      {
        heading: null,
        lines: ["1 keyword unknown: list checked only to position 30"],
      },
    ]);
  });

  it("reads the day and every reason to a screen reader, without a value", () => {
    const groups = gapGroups(germanT, [own]);

    expect(gapDayLabel(germanT, "2026-12-16", groups, "de")).toBe(
      "16. Dez.: kein Wert. 1 Keyword unbekannt: Liste nur bis Platz 30 geprüft",
    );
    expect(
      gapDayLabel(
        englishT,
        "2026-12-16",
        gapGroups(englishT, [own], "en"),
        "en",
      ),
    ).toBe(
      "16 Dec: no value. 1 keyword unknown: list checked only to position 30",
    );
  });
});

describe("the strips of a chart", () => {
  const points = [
    { date: "2026-12-15", value: 10, x: 100 },
    { date: "2026-12-16", value: null, x: 110 },
    { date: "2026-12-17", value: null, x: 120 },
    { date: "2026-12-18", value: 12, x: 130 },
  ];

  it("are one per day without a value for a reason, as wide as its room", () => {
    const strips = gapStrips(
      germanT,
      [
        {
          name: "own.de",
          own: true,
          points,
          gaps: [{ date: "2026-12-16", reasons: [reason("missed")] }],
        },
      ],
      { start: 90, end: 140 },
    );

    expect(strips.map(({ date, from, to }) => ({ date, from, to }))).toEqual([
      { date: "2026-12-16", from: 105, to: 115 },
    ]);
    expect(strips[0]!.label).toBe(
      "16. Dez.: kein Wert. 1 Keyword unbekannt: Messung ausgeblieben",
    );
  });
});
