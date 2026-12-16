import { describe, expect, it } from "vitest";

import type { MeasureDto } from "~~/shared/types/measures";

import {
  DEFAULT_MEASURE_FILTERS,
  aggregateEffect,
  doneChartRange,
  doneRows,
  doneRecently,
  formatSignedPercent,
  groupMeasures,
  keywordOptions,
  matchesMeasure,
  measurePageLabel,
  measureQuery,
  measureSinceDay,
  pageOptions,
  parseMeasureQuery,
  sortMeasures,
  tileCounts,
  visibleMeasures,
} from "./measures";

const TODAY = "2026-12-15";

const measure = (over: Partial<MeasureDto> & { id: string }): MeasureDto => ({
  title: over.id,
  description: "",
  status: "planned",
  priority: null,
  keywords: [],
  pages: [],
  createdAt: "2026-12-14T09:00:00.000Z",
  updatedAt: "2026-12-14T09:00:00.000Z",
  doneOn: null,
  evidence: null,
  effect: null,
  ...over,
});

const effect = (before: number, after: number, status = "complete") =>
  ({
    basis: "pages",
    clicks: {
      status,
      before,
      after,
      deltaPercent: before ? ((after - before) / before) * 100 : null,
    },
    position: { before: 11, after: 8 },
    completeFrom: "2026-12-16",
  }) as MeasureDto["effect"];

describe("parseMeasureQuery", () => {
  it("reads every filter and the picked measure", () => {
    expect(
      parseMeasureQuery({
        status: "done",
        keyword: "  Hochzeitsfotograf   JENA ",
        page: "https://example.com/a///",
        priority: "high",
        sort: "oldest",
        measure: "m1",
      }),
    ).toEqual({
      filters: {
        status: "done",
        keyword: "hochzeitsfotograf jena",
        page: "https://example.com/a",
        priority: "high",
        sort: "oldest",
      },
      measure: "m1",
    });
  });

  it("falls back to the defaults for unknown values and takes the first of a list", () => {
    const { filters, measure: picked } = parseMeasureQuery({
      status: "nope",
      priority: "urgent",
      sort: ["newest", "oldest"],
    });
    expect(filters).toEqual({
      status: "open",
      keyword: "",
      page: "",
      priority: "",
      sort: "newest",
    });
    expect(picked).toBeNull();
  });

  it("accepts the priority filter for measures without one", () => {
    expect(parseMeasureQuery({ priority: "none" }).filters.priority).toBe(
      "none",
    );
  });
});

describe("measureQuery", () => {
  it("leaves defaults and empty values out", () => {
    expect(measureQuery(parseMeasureQuery({}).filters)).toEqual({});
  });

  it("round-trips what was set", () => {
    const query = {
      status: "all",
      keyword: "a b",
      page: "https://example.com/x",
      priority: "low",
      sort: "newest",
      measure: "m9",
    };
    const { filters, measure: picked } = parseMeasureQuery(query);
    expect(measureQuery(filters, picked)).toEqual(query);
  });
});

describe("matchesMeasure", () => {
  const f = (over: Partial<typeof DEFAULT_MEASURE_FILTERS>) => ({
    ...DEFAULT_MEASURE_FILTERS,
    ...over,
  });
  const base = measure({
    id: "a",
    title: "Hauptinhalt ausbauen",
    description: "Abschnitte zu Preisen ergänzen",
    priority: "high",
    keywords: [{ text: "Hochzeitsfotograf Jena", trackedId: null }],
    pages: [{ url: "https://example.com/jena/", pageId: null }],
  });

  it("the default status shows what is still to do", () => {
    for (const status of ["suggested", "planned", "in_progress"] as const) {
      expect(matchesMeasure({ ...base, status }, f({}))).toBe(true);
    }
    for (const status of ["done", "dismissed"] as const) {
      expect(matchesMeasure({ ...base, status }, f({}))).toBe(false);
    }
  });

  it("filters by one status, or none", () => {
    expect(matchesMeasure(base, f({ status: "in_progress" }))).toBe(false);
    expect(matchesMeasure(base, f({ status: "planned" }))).toBe(true);
    expect(
      matchesMeasure({ ...base, status: "dismissed" }, f({ status: "all" })),
    ).toBe(true);
  });

  it("compares keywords and pages the way the app does", () => {
    expect(matchesMeasure(base, f({ keyword: "hochzeitsfotograf jena" }))).toBe(
      true,
    );
    expect(matchesMeasure(base, f({ keyword: "anderes" }))).toBe(false);
    expect(matchesMeasure(base, f({ page: "https://example.com/jena" }))).toBe(
      true,
    );
    expect(matchesMeasure(base, f({ page: "https://example.com/" }))).toBe(
      false,
    );
  });

  it("filters by priority, including none", () => {
    expect(matchesMeasure(base, f({ priority: "high" }))).toBe(true);
    expect(matchesMeasure(base, f({ priority: "low" }))).toBe(false);
    expect(matchesMeasure(base, f({ priority: "none" }))).toBe(false);
    expect(
      matchesMeasure({ ...base, priority: null }, f({ priority: "none" })),
    ).toBe(true);
  });

  it("searches title, description, keywords and pages", () => {
    for (const search of ["AUSBAUEN", "preisen", "jena", "example.com"]) {
      expect(matchesMeasure(base, f({ search }))).toBe(true);
    }
    expect(matchesMeasure(base, f({ search: "zzz" }))).toBe(false);
  });
});

describe("sortMeasures", () => {
  const list = [
    measure({
      id: "old-low",
      priority: "low",
      createdAt: "2026-12-01T00:00:00Z",
    }),
    measure({ id: "new-none", createdAt: "2026-12-14T00:00:00Z" }),
    measure({
      id: "old-crit",
      priority: "critical",
      createdAt: "2026-12-02T00:00:00Z",
    }),
    measure({
      id: "new-crit",
      priority: "critical",
      createdAt: "2026-12-10T00:00:00Z",
    }),
  ];
  const ids = (sort: "priority" | "newest" | "oldest") =>
    sortMeasures(list, sort).map((item) => item.id);

  it("puts the priority first and the newest first within it", () => {
    expect(ids("priority")).toEqual([
      "new-crit",
      "old-crit",
      "old-low",
      "new-none",
    ]);
  });

  it("sorts by creation, both ways", () => {
    expect(ids("newest")).toEqual([
      "new-none",
      "new-crit",
      "old-crit",
      "old-low",
    ]);
    expect(ids("oldest")).toEqual([
      "old-low",
      "old-crit",
      "new-crit",
      "new-none",
    ]);
  });

  it("does not change the list it is given", () => {
    sortMeasures(list, "oldest");
    expect(list[0]!.id).toBe("old-low");
  });
});

describe("visibleMeasures and groupMeasures", () => {
  const list = [
    measure({ id: "wip", status: "in_progress" }),
    measure({ id: "open", status: "planned" }),
    measure({ id: "ticked", status: "done", doneOn: TODAY }),
    measure({ id: "gone", status: "dismissed" }),
    measure({ id: "idea", status: "suggested" }),
  ];

  it("shows a ticked measure although the filter hides done ones", () => {
    const held = { ticked: "planned" } as const;
    expect(
      visibleMeasures(list, DEFAULT_MEASURE_FILTERS, held)
        .map((m) => m.id)
        .sort(),
    ).toEqual(["idea", "open", "ticked", "wip"]);
    expect(
      visibleMeasures(list, DEFAULT_MEASURE_FILTERS, {}).map((m) => m.id),
    ).not.toContain("ticked");
  });

  it("groups in the fixed order and keeps a ticked measure in its former group", () => {
    const groups = groupMeasures(list, { ticked: "planned" });
    expect(groups.map((group) => group.status)).toEqual([
      "in_progress",
      "suggested",
      "planned",
      "dismissed",
    ]);
    expect(
      groups
        .find((group) => group.status === "planned")!
        .items.map((m) => m.id),
    ).toEqual(["open", "ticked"]);
  });

  it("leaves out empty groups", () => {
    expect(groupMeasures([])).toEqual([]);
  });
});

describe("measureSinceDay", () => {
  it("is the day it was done for a done measure, else the day it was created", () => {
    expect(
      measureSinceDay(
        measure({ id: "a", status: "done", doneOn: "2026-12-02" }),
      ),
    ).toBe("2026-12-02");
    expect(measureSinceDay(measure({ id: "b" }))).toBe("2026-12-14");
  });
});

describe("tiles", () => {
  const list = [
    measure({ id: "1" }),
    measure({ id: "2" }),
    measure({ id: "3", status: "in_progress" }),
    measure({ id: "4", status: "suggested" }),
    measure({ id: "5", status: "dismissed" }),
    measure({ id: "6", status: "done", doneOn: "2026-12-02" }),
    measure({ id: "7", status: "done", doneOn: "2026-09-17" }),
    measure({ id: "8", status: "done", doneOn: "2026-09-16" }),
  ];

  it("counts what is open, in work and suggested, and what was done in 90 days", () => {
    expect(tileCounts(list, TODAY)).toEqual({
      planned: 2,
      inProgress: 1,
      suggested: 1,
      active: 4,
      done: 2,
    });
  });

  it("the 90 days include today and the 89 before it", () => {
    expect(doneRecently(list, TODAY).map((m) => m.id)).toEqual(["6", "7"]);
  });
});

describe("aggregateEffect", () => {
  it("sums the complete effects of the last 90 days", () => {
    const list = [
      measure({
        id: "a",
        status: "done",
        doneOn: "2026-12-01",
        effect: effect(40, 47),
      }),
      measure({
        id: "b",
        status: "done",
        doneOn: "2026-11-20",
        effect: effect(75, 78),
      }),
    ];
    expect(aggregateEffect(list, TODAY)).toEqual({
      before: 115,
      after: 125,
      percent: 9,
    });
  });

  it("ignores windows that are not complete, old measures and open ones", () => {
    const list = [
      measure({
        id: "p",
        status: "done",
        doneOn: "2026-12-10",
        effect: effect(10, 90, "partial"),
      }),
      measure({
        id: "o",
        status: "done",
        doneOn: "2026-01-10",
        effect: effect(10, 90),
      }),
      measure({ id: "n", status: "planned", effect: effect(10, 90) }),
    ];
    expect(aggregateEffect(list, TODAY)).toBeNull();
  });

  it("has no basis when nothing was clicked before", () => {
    expect(
      aggregateEffect(
        [
          measure({
            id: "z",
            status: "done",
            doneOn: "2026-12-01",
            effect: effect(0, 5),
          }),
        ],
        TODAY,
      ),
    ).toBeNull();
  });
});

describe("formatSignedPercent", () => {
  it("signs and spaces the number by language", () => {
    expect(formatSignedPercent(9)).toBe("+9 %");
    expect(formatSignedPercent(-4)).toBe("−4 %");
    expect(formatSignedPercent(0)).toBe("±0 %");
    expect(formatSignedPercent(9, "en")).toBe("+9%");
  });
});

describe("done panel", () => {
  const list = [
    measure({ id: "a", status: "done", doneOn: "2026-12-02" }),
    measure({ id: "b", status: "done", doneOn: "2026-11-21" }),
    measure({ id: "c", status: "done", doneOn: "2026-01-05" }),
    measure({ id: "d" }),
  ];

  it("lists the done measures newest first, limited to 90 days or all", () => {
    expect(doneRows(list, "90", TODAY).map((m) => m.id)).toEqual(["a", "b"]);
    expect(doneRows(list, "all", TODAY).map((m) => m.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("charts the 90 days, or everything since the oldest, at most a year", () => {
    expect(doneChartRange(doneRows(list, "90", TODAY), "90", TODAY)).toEqual({
      startDate: "2026-09-17",
      endDate: TODAY,
    });
    expect(doneChartRange(doneRows(list, "all", TODAY), "all", TODAY)).toEqual({
      startDate: "2025-12-29",
      endDate: TODAY,
    });
    expect(
      doneChartRange(
        [measure({ id: "y", status: "done", doneOn: "2024-03-01" })],
        "all",
        TODAY,
      ).startDate,
    ).toBe("2025-12-16");
    expect(
      doneChartRange(
        [measure({ id: "x", status: "done", doneOn: "2026-10-01" })],
        "all",
        TODAY,
      ).startDate,
    ).toBe("2026-09-10");
  });
});

describe("filter options", () => {
  const list = [
    measure({
      id: "a",
      keywords: [{ text: "Fotograf Jena", trackedId: null }],
      pages: [{ url: "https://example.com/jena/", pageId: null }],
    }),
    measure({
      id: "b",
      keywords: [
        { text: "fotograf  jena", trackedId: null },
        { text: "Bewerbungsfotos", trackedId: null },
      ],
      pages: [{ url: "https://example.com/jena", pageId: null }],
    }),
  ];

  it("lists a keyword once, however it is spelled", () => {
    expect(keywordOptions(list)).toEqual([
      { value: "bewerbungsfotos", label: "Bewerbungsfotos" },
      { value: "fotograf jena", label: "Fotograf Jena" },
    ]);
  });

  it("keeps a keyword from the address choosable", () => {
    expect(keywordOptions(list, "neu").map((o) => o.value)).toContain("neu");
  });

  it("lists a page once, without its trailing slash as the value", () => {
    expect(
      pageOptions(list, (url) => url.replace("https://example.com", "")),
    ).toEqual([{ value: "https://example.com/jena", label: "/jena/" }]);
  });
});

describe("measurePageLabel", () => {
  it("shows the home page as host and slash, other pages as their path", () => {
    expect(
      measurePageLabel("https://www.beispiel-studio.de/", "beispiel-studio.de"),
    ).toBe("beispiel-studio.de/");
    expect(
      measurePageLabel("https://beispiel-studio.de", "beispiel-studio.de"),
    ).toBe("beispiel-studio.de/");
    expect(
      measurePageLabel(
        "https://beispiel-studio.de/galerie/",
        "beispiel-studio.de",
      ),
    ).toBe("/galerie/");
  });
});
