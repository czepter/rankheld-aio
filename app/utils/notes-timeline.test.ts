import { describe, expect, it } from "vitest";
import {
  clicksAfter,
  clicksCards,
  clicksChart,
  formatPlaces,
  groupByMonth,
  keywordTargetText,
  linkedLabel,
  pageTargetText,
  positionAfter,
  rankingStatus,
  searchNotes,
  type ClicksWindow,
  type NoteTarget,
  type TimelineNote,
} from "./notes-timeline";
import { germanT } from "../test/locale-t";

const target = (extra: Partial<NoteTarget> = {}): NoteTarget => ({
  value: "hochzeitsfotograf jena",
  status: "rankt",
  position: 4.2,
  positionDelta: 1,
  clicksDeltaPercent: 12,
  ...extra,
});

const clicks = (extra: Partial<ClicksWindow> = {}): ClicksWindow => ({
  status: "complete",
  before: 5610,
  after: 5778,
  deltaPercent: 3,
  beforeDaysWithData: 14,
  afterDaysWithData: 14,
  afterFinalDays: 14,
  daily: [],
  ...extra,
});

const note = (
  summary: Partial<TimelineNote["summary"]> = {},
  extra: Partial<TimelineNote> = {},
): TimelineNote => ({
  id: "a",
  date: "2026-11-03",
  note: "Startseite überarbeitet",
  keywords: ["hochzeitsfotograf jena"],
  pages: [],
  kind: "note",
  clicksWindow: clicks(),
  targetSummary: { keywordCount: 1, pageCount: 0, label: "1 Keyword" },
  summary: {
    status: "rankt",
    averagePosition: 4.2,
    positionDelta: 1.3,
    isPartial: false,
    ...summary,
  },
  keywordDetails: [target()],
  pageDetails: [],
  ...extra,
});

describe("month grouping", () => {
  it("keeps the order and names each month once", () => {
    const months = groupByMonth([
      { date: "2026-11-20" },
      { date: "2026-11-03" },
      { date: "2026-09-30" },
    ]);

    expect(months.map((month) => [month.label, month.rows.length])).toEqual([
      ["November 2026", 2],
      ["September 2026", 1],
    ]);
  });
});

describe("the position column", () => {
  it("shows the signed change and the average, never before and after", () => {
    expect(positionAfter(note(), germanT)).toEqual({
      value: "+1,3 Plätze",
      tone: "better",
      lines: ["Ø 4,2"],
    });
    expect(positionAfter(note({ positionDelta: -2 }), germanT).tone).toBe(
      "worse",
    );
  });

  it("says that nothing is linked", () => {
    const unlinked = note({}, { keywordDetails: [] });
    expect(positionAfter(unlinked, germanT)).toEqual({
      value: "—",
      tone: "neutral",
      lines: ["nichts verknüpft"],
    });
  });

  it("says that there is no comparison", () => {
    expect(positionAfter(note({ positionDelta: null }), germanT)).toEqual({
      value: "—",
      tone: "neutral",
      lines: ["kein Vergleich", "Ø 4,2"],
    });
  });

  it("tells a window without data apart from one still running", () => {
    const none = { positionDelta: null, averagePosition: null };
    expect(positionAfter(note(none), germanT).lines).toEqual(["keine Daten"]);
    expect(
      positionAfter(note({ ...none, isPartial: true }), germanT).lines,
    ).toEqual(["noch keine Daten"]);
  });

  it("marks values of a partial window", () => {
    expect(positionAfter(note({ isPartial: true }), germanT).lines).toContain(
      "bisher, noch keine 14 Tage",
    );
  });
});

describe("the clicks column", () => {
  const open = { after: null, deltaPercent: null };

  it("shows the change and both sums of a complete window", () => {
    expect(clicksAfter(clicks(), germanT)).toEqual({
      value: "+3 %",
      tone: "better",
      lines: ["5.610 → 5.778"],
    });
    expect(clicksAfter(clicks({ deltaPercent: -3 }), germanT)).toMatchObject({
      value: "−3 %",
      tone: "worse",
    });
    expect(clicksAfter(clicks({ deltaPercent: 0 }), germanT)).toMatchObject({
      value: "±0 %",
      tone: "neutral",
    });
  });

  it("gives no percentage without clicks before", () => {
    expect(
      clicksAfter(
        clicks({ before: 0, after: 12, deltaPercent: null }),
        germanT,
      ),
    ).toEqual({
      value: "—",
      tone: "neutral",
      lines: ["0 → 12", "kein Vergleich"],
    });
  });

  it("counts the final days of a running window, without a percentage", () => {
    const pending = (afterFinalDays: number) =>
      clicksAfter(
        clicks({ ...open, status: "pending", afterFinalDays }),
        germanT,
      );

    expect(pending(5)).toEqual({
      value: "—",
      tone: "neutral",
      lines: ["erst 5 Tage Daten"],
    });
    expect(pending(1).lines).toEqual(["erst 1 Tag Daten"]);
    expect(pending(0).lines).toEqual(["noch keine Daten danach"]);
  });

  it("shows the value of a partial window with the days it rests on", () => {
    expect(
      clicksAfter(
        clicks({
          ...open,
          status: "partial",
          before: 50,
          after: 53,
          deltaPercent: 6,
          afterFinalDays: 5,
        }),
        germanT,
      ),
    ).toEqual({ value: "+6 %", tone: "better", lines: ["erst 5 Tage Daten"] });
    expect(
      clicksAfter(
        clicks({ ...open, status: "partial", afterFinalDays: 3 }),
        germanT,
      ),
    ).toEqual({ value: "—", tone: "neutral", lines: ["erst 3 Tage Daten"] });
  });

  it("names the stored days of an incomplete window", () => {
    expect(
      clicksAfter(
        clicks({
          ...open,
          status: "incomplete",
          before: null,
          beforeDaysWithData: 13,
          afterDaysWithData: 9,
        }),
        germanT,
      ).lines,
    ).toEqual([
      "Daten unvollständig",
      "davor 13 von 14, danach 9 von 14 Tagen",
    ]);
  });

  it("says why there are no numbers at all", () => {
    const none = { ...open, before: null };
    expect(
      clicksAfter(clicks({ ...none, status: "no-data" }), germanT),
    ).toMatchObject({
      value: "—",
      lines: ["keine Daten"],
    });
    expect(
      clicksAfter(clicks({ ...none, status: "no-property" }), germanT).lines,
    ).toEqual(["Search Console nicht verbunden"]);
  });
});

describe("the drawer's click cards", () => {
  it("shows both sums and the change", () => {
    expect(clicksCards(clicks(), germanT)).toMatchObject([
      { label: "Davor", value: "5.610", change: null, note: null },
      { label: "Danach", value: "5.778", change: "+3 %", note: null },
    ]);
  });

  it("shows a dash and the reason for a missing sum, never 0", () => {
    expect(
      clicksCards(
        clicks({
          status: "pending",
          after: null,
          deltaPercent: null,
          afterFinalDays: 5,
        }),
        germanT,
      ),
    ).toMatchObject([
      { value: "5.610", note: null },
      { value: "—", change: null, note: "erst 5 Tage Daten" },
    ]);
  });

  it("says that there is no comparison", () => {
    expect(
      clicksCards(clicks({ before: 0, deltaPercent: null }), germanT)[1],
    ).toMatchObject({ value: "5.778", note: "kein Vergleich" });
  });
});

describe("the drawer's click chart", () => {
  it("keeps a day without data as a gap", () => {
    expect(
      clicksChart(
        clicks({
          daily: [
            { date: "2026-11-01", clicks: 0 },
            { date: "2026-11-02", clicks: null },
          ],
        }),
      ),
    ).toEqual({
      startDate: "2026-11-01",
      endDate: "2026-11-02",
      points: [
        { date: "2026-11-01", value: 0 },
        { date: "2026-11-02", value: null },
      ],
    });
  });

  it("is not drawn without any day of data", () => {
    expect(clicksChart(clicks({ daily: [] }))).toBeNull();
    expect(
      clicksChart(clicks({ daily: [{ date: "2026-11-01", clicks: null }] })),
    ).toBeNull();
  });
});

describe("drawer targets", () => {
  it("writes places with their sign", () => {
    expect(formatPlaces(1, germanT)).toBe("+1,0 Platz");
    expect(formatPlaces(-0.8, germanT)).toBe("−0,8 Plätze");
    expect(formatPlaces(0, germanT)).toBe("±0 Plätze");
  });

  it("writes position and change of a keyword", () => {
    expect(keywordTargetText(target(), germanT).text).toBe(
      "Position 4,2 · +1,0 Platz",
    );
    expect(keywordTargetText(target({ position: null }), germanT).text).toBe(
      "keine Daten",
    );
  });

  it("shows no click percentage for a partial window", () => {
    expect(pageTargetText(target(), true, germanT).text).toBe(
      "noch keine 14 Tage",
    );
    expect(pageTargetText(target(), false, germanT).text).toBe("+12 % Klicks");
    expect(
      pageTargetText(target({ clicksDeltaPercent: null }), false, germanT).text,
    ).toBe("kein Vergleich");
  });

  it("gives no ranking status while the window is partial", () => {
    expect(rankingStatus(note({ isPartial: true }), germanT)).toBeNull();
    expect(rankingStatus(note({}, { keywordDetails: [] }), germanT)).toBeNull();
    expect(rankingStatus(note(), germanT)).toBe("rankt");
  });
});

describe("search", () => {
  it("matches text, both date forms and the linked targets", () => {
    const notes = [note()];
    for (const needle of ["startseite", "03.11.2026", "2026-11", "jena"]) {
      expect(searchNotes(notes, needle, germanT), needle).toHaveLength(1);
    }
    expect(searchNotes(notes, "sitemap", germanT)).toHaveLength(0);
  });

  it("counts the linked targets in German", () => {
    expect(linkedLabel(note(), germanT)).toBe("1 Keyword");
  });
});
