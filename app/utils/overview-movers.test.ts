import { describe, expect, it } from "vitest";

import type { MoverRow, MoverSource } from "~~/shared/types/movers";
import de from "../../i18n/locales/de";
import en from "../../i18n/locales/en";
import { asOfLine } from "./as-of-line";
import { presentMover, serpMoversAsOf, splitMovers } from "./overview-movers";
import type { Translate } from "./serp-section";
import {
  SCENARIO_EXPECTED,
  SCENARIO_KEYWORDS,
  scenarioMovement,
} from "~~/shared/utils/__fixtures__/rank-movement-scenario";

/* A plain lookup, plus the singular/plural pick of "a | b" by the count. */
const translator =
  (messages: unknown): Translate =>
  (key, named = {}, plural) => {
    const message = key
      .split(".")
      .reduce<unknown>(
        (node, part) => (node as Record<string, unknown>)?.[part],
        messages,
      );
    if (typeof message !== "string") throw new Error(`no text for ${key}`);
    const forms = message.split(" | ");
    const chosen =
      plural === undefined || forms.length === 1
        ? message
        : forms[plural === 1 ? 0 : 1]!;
    return chosen.replace(/\{(\w+)\}/g, (_, name: string) =>
      String(named[name]),
    );
  };
const t = translator(de);

const row = (
  source: MoverSource,
  delta: number | null,
  overrides: Partial<MoverRow> = {},
): MoverRow => ({
  key: `${source}:${delta}`,
  source,
  label: `${source} ${delta}`,
  delta,
  unit: "",
  current: "",
  before: null,
  after: null,
  path: null,
  ...overrides,
});

const keys = (rows: MoverRow[]) => rows.map((item) => item.key);

describe("splitMovers", () => {
  it("counts a falling LCP as a win and a rising one as a loss", () => {
    const { winners, losers } = splitMovers([
      row("onpage", -1.2),
      row("onpage", 2.2),
      row("serp", 3),
      row("serp", -4),
      row("gsc", 0),
    ]);

    expect(keys(winners)).toEqual(["serp:3", "onpage:-1.2"]);
    expect(keys(losers)).toEqual(["serp:-4", "onpage:2.2"]);
  });

  it("sorts within a source, deals the sources in turn and stops at five", () => {
    const { winners, losers } = splitMovers([
      row("gsc", 1),
      row("gsc", 6),
      row("gsc", 3),
      row("serp", 2),
      row("serp", 40),
      row("onpage", -0.6),
      row("onpage", -2),
    ]);

    expect(keys(winners)).toEqual([
      "gsc:6",
      "serp:40",
      "onpage:-2",
      "gsc:3",
      "serp:2",
    ]);
    expect(losers).toEqual([]);
  });

  /* RANKH-148: the SERP overview's rule and order. At depth 30 "4 → 30+"
     counts as at least 27 places, before "5 → 25" (20). */
  it("counts SERP keywords that left or entered the list, by the places at least moved", () => {
    const { winners, losers } = splitMovers([
      row("serp", -20, {
        key: "5 to 25",
        movement: { kind: "moved", from: 5, to: 25 },
      }),
      row("serp", null, {
        key: "29 out",
        movement: { kind: "left", from: 29, depth: 30 },
      }),
      row("serp", null, {
        key: "4 out",
        movement: { kind: "left", from: 4, depth: 30 },
      }),
      row("serp", null, {
        key: "in",
        movement: { kind: "entered", to: 4, depth: 30 },
      }),
    ]);
    expect(keys(winners)).toEqual(["in"]);
    expect(keys(losers)).toEqual(["4 out", "5 to 25", "29 out"]);
  });

  it("lists the shared scenario as the SERP overview does", () => {
    const rows = SCENARIO_KEYWORDS.flatMap((entry) => {
      const movement = scenarioMovement(entry);
      return movement
        ? [
            row(
              "serp",
              movement.kind === "moved" ? movement.from - movement.to : null,
              {
                key: entry.keyword,
                label: entry.keyword,
                before: entry.before,
                after: entry.after,
                movement,
              },
            ),
          ]
        : [];
    });
    const { winners, losers } = splitMovers(rows);
    expect(keys(winners)).toEqual(SCENARIO_EXPECTED.winners);
    expect(keys(losers)).toEqual(SCENARIO_EXPECTED.losers);
    expect(
      losers.map((mover) => {
        const shown = presentMover(mover, t);
        return [shown.secondary, shown.value, shown.tone];
      }),
    ).toEqual([
      ["SERP Tracking · Position 4 → 30+", "herausgefallen", "worse"],
      ["SERP Tracking · Position 5 → 25", "−20 Plätze", "worse"],
      ["SERP Tracking · Position 29 → 30+", "herausgefallen", "worse"],
    ]);
  });

  it("is empty without movements", () => {
    expect(splitMovers([])).toEqual({ winners: [], losers: [] });
  });
});

describe("presentMover", () => {
  it("writes a Search Console position movement", () => {
    expect(
      presentMover(row("gsc", 4.4, { before: 14.2, after: 9.8 }), t),
    ).toMatchObject({
      source: "gsc",
      secondary: "Search Console · Position 14,2 → 9,8",
      value: "+4,4 Positionen",
      tone: "better",
      mono: false,
    });
  });

  it("writes SERP places, singular included", () => {
    expect(
      presentMover(row("serp", 8, { before: 14, after: 6 }), t),
    ).toMatchObject({
      secondary: "SERP Tracking · Position 14 → 6",
      value: "+8 Plätze",
    });
    expect(
      presentMover(row("serp", -1, { before: 3, after: 4 }), t).value,
    ).toBe("−1 Platz");
  });

  /* The server only sends a SERP mover with both positions (movers.test.ts):
     a missing side may as well be unknown, so it says nothing. */
  it("claims no entering or leaving for a missing position", () => {
    expect(
      presentMover(row("serp", 5, { before: null, after: 90 }), t).secondary,
    ).toBe("SERP Tracking");
    expect(
      presentMover(row("serp", -5, { before: 96, after: null }), t).secondary,
    ).toBe("SERP Tracking");
  });

  it("writes a SERP keyword that left or entered the list as the SERP overview does", () => {
    const left = row("serp", null, {
      before: 4,
      movement: { kind: "left", from: 4, depth: 30 },
    });
    const entered = row("serp", null, {
      after: 4,
      movement: { kind: "entered", to: 4, depth: 100 },
    });
    expect(presentMover(left, t)).toMatchObject({
      secondary: "SERP Tracking · Position 4 → 30+",
      value: "herausgefallen",
      tone: "worse",
    });
    expect(presentMover(entered, t)).toMatchObject({
      secondary: "SERP Tracking · Position 100+ → 4",
      value: "neu",
      tone: "better",
    });
    /* The new texts are keys, so English reads them in English. */
    expect(presentMover(left, translator(en)).value).toBe("dropped out");
  });

  it("writes an LCP movement with the project-relative path", () => {
    expect(
      presentMover(
        row("onpage", 2.2, {
          label: "https://example.com/blog/limits",
          before: 2.1,
          after: 4.3,
        }),
        t,
        "https://www.example.com",
      ),
    ).toMatchObject({
      label: "/blog/limits",
      mono: true,
      secondary: "OnPage · LCP 2,1 s → 4,3 s",
      value: "+2,2 s",
      tone: "worse",
    });
  });

  it("keeps only the source when a side is unknown", () => {
    expect(presentMover(row("gsc", 2), t).secondary).toBe("Search Console");
  });
});

/* RANKH-147: the dashboard's lists name the days of their SERP rows. */
describe("serpMoversAsOf", () => {
  const serp = (day: string | null) =>
    row("serp", 3, { key: `serp:${day}`, measuredOn: day });

  it("names one day, or the span of several", () => {
    expect(serpMoversAsOf([serp("2026-12-24"), serp("2026-12-24")])).toEqual({
      from: "2026-12-24",
      to: "2026-12-24",
    });
    expect(serpMoversAsOf([serp("2026-12-24"), serp("2026-12-17")])).toEqual({
      from: "2026-12-17",
      to: "2026-12-24",
    });
  });

  it("leaves the rows of other sources out", () => {
    expect(
      serpMoversAsOf([row("gsc", 2), row("onpage", -1), serp("2026-12-20")]),
    ).toEqual({ from: "2026-12-20", to: "2026-12-20" });
  });

  it("names no day without a SERP row, so a list without movement has none", () => {
    expect(serpMoversAsOf([])).toBeNull();
    expect(serpMoversAsOf([row("gsc", 2), row("onpage", 1)])).toBeNull();
    expect(serpMoversAsOf([serp(null)])).toBeNull();
  });

  it("writes the line in German and English", () => {
    const day = (iso: string) => iso.split("-").reverse().join(".");
    const line = (messages: unknown, rows: MoverRow[]) => {
      const tr = translator(messages);
      const asOf = asOfLine(
        (key, named) => tr(key, named),
        serpMoversAsOf(rows),
        day,
      );
      return tr("serp.overview.movers.serpAsOf", { asOf });
    };
    expect(line(de, [serp("2026-12-24")])).toBe(
      "SERP Tracking: Stand 24.12.2026",
    );
    expect(line(en, [serp("2026-12-17"), serp("2026-12-24")])).toBe(
      "SERP Tracking: As of 17.12.2026–24.12.2026",
    );
  });
});
