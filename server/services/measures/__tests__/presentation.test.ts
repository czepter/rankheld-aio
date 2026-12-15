import { describe, expect, it } from "vitest";

import type { AnnotationRow } from "#server/repositories/annotation.repo";
import type { MeasureEvidence } from "~~/shared/types/measures";

import {
  joinMeasureNote,
  normalizeMeasureLinks,
  readMeasureEvidence,
  readMeasurePriority,
  readMeasureStatus,
  splitMeasureNote,
  toMeasureDto,
} from "../presentation";

const evidence: MeasureEvidence = {
  source: "page_comparison",
  comparisonId: "cmp-1",
  trackedKeywordId: "tk-1",
  gapKey: "content.words",
  area: "content",
  comparedAt: "2026-12-14T10:00:00.000Z",
  pages: [
    { domain: "meine-seite.example", rank: 5 },
    { domain: "rivale.example", rank: null },
  ],
  values: [150, 1200, { matched: 1, total: 4 }, null, true, "x"],
};

const row = (overrides: Partial<AnnotationRow> = {}): AnnotationRow => ({
  id: 1,
  cuid: "m-1",
  projectId: 1,
  userId: "u",
  date: "2026-12-10",
  note: "Titel\nBeschreibung",
  kind: "measure",
  status: "planned",
  priority: "high",
  evidence: null,
  createdByClientId: null,
  idempotencyKey: null,
  createdAt: new Date("2026-12-10T09:00:00.000Z"),
  updatedAt: new Date("2026-12-11T09:00:00.000Z"),
  ...overrides,
});

const dto = (
  overrides: Partial<AnnotationRow> = {},
  extra: Partial<Parameters<typeof toMeasureDto>[0]> = {},
) =>
  toMeasureDto({
    row: row(overrides),
    keywords: [],
    pages: [],
    trackedIds: new Map(),
    pageIds: new Map(),
    effect: null,
    ...extra,
  });

describe("splitMeasureNote", () => {
  it("takes the first line as the title and the rest as the description", () => {
    expect(splitMeasureNote("Titel\nZeile eins\n\nZeile zwei")).toEqual({
      title: "Titel",
      description: "Zeile eins\n\nZeile zwei",
    });
  });

  it("allows an empty description and trims both", () => {
    expect(splitMeasureNote("  Titel \n")).toEqual({
      title: "Titel",
      description: "",
    });
    expect(splitMeasureNote("Nur ein Titel")).toEqual({
      title: "Nur ein Titel",
      description: "",
    });
  });

  it("reads windows line breaks and skips leading blank lines", () => {
    expect(splitMeasureNote("\r\n Titel\r\nText")).toEqual({
      title: "Titel",
      description: "Text",
    });
  });

  it("joins as title, line break, description", () => {
    expect(joinMeasureNote("Titel", "")).toBe("Titel");
    expect(splitMeasureNote(joinMeasureNote("Titel", "Text"))).toEqual({
      title: "Titel",
      description: "Text",
    });
  });
});

describe("reading stored text", () => {
  it("reads a missing or unknown status as planned", () => {
    expect(readMeasureStatus(null)).toBe("planned");
    expect(readMeasureStatus("erledigt")).toBe("planned");
    expect(readMeasureStatus("in_progress")).toBe("in_progress");
    expect(readMeasureStatus("suggested")).toBe("suggested");
  });

  it("reads an unknown priority as none", () => {
    expect(readMeasurePriority("urgent")).toBeNull();
    expect(readMeasurePriority(null)).toBeNull();
    expect(readMeasurePriority("critical")).toBe("critical");
  });

  it("keeps evidence that fits and drops what does not", () => {
    expect(readMeasureEvidence(evidence)).toEqual(evidence);
    expect(readMeasureEvidence({ ...evidence, extra: 1 })).toEqual(evidence);
    expect(readMeasureEvidence({ ...evidence, ownWorse: true })).toEqual({
      ...evidence,
      ownWorse: true,
    });
    expect(readMeasureEvidence({ ...evidence, ownWorse: "yes" })).toBeNull();
    expect(readMeasureEvidence({ ...evidence, area: "nope" })).toBeNull();
    expect(readMeasureEvidence({ source: "page_comparison" })).toBeNull();
    expect(readMeasureEvidence("text")).toBeNull();
    expect(readMeasureEvidence(null)).toBeNull();
  });
});

describe("normalizeMeasureLinks", () => {
  it("trims, drops empty ones and duplicates, and keeps a comma in an url", () => {
    expect(
      normalizeMeasureLinks([
        " https://a.example/x?a=1,2 ",
        "",
        "https://a.example/x?a=1,2",
        "b, c",
      ]),
    ).toEqual(["https://a.example/x?a=1,2", "b, c"]);
  });

  it("keeps at most 50", () => {
    const many = Array.from({ length: 80 }, (_, i) => `k${i}`);
    expect(normalizeMeasureLinks(many)).toHaveLength(50);
  });
});

describe("toMeasureDto", () => {
  it("shows a stored done measure with its day, links and ids", () => {
    const result = dto(
      { status: "done", evidence },
      {
        keywords: ["hochzeitsfotograf jena", "unbekannt"],
        pages: ["https://a.example/x", "https://b.example/"],
        trackedIds: new Map([["hochzeitsfotograf jena", "tk-1"]]),
        pageIds: new Map([["https://a.example/x", "pg-1"]]),
      },
    );

    expect(result).toMatchObject({
      id: "m-1",
      title: "Titel",
      description: "Beschreibung",
      status: "done",
      priority: "high",
      doneOn: "2026-12-10",
      createdAt: "2026-12-10T09:00:00.000Z",
      updatedAt: "2026-12-11T09:00:00.000Z",
      evidence,
    });
    expect(result.keywords).toEqual([
      { text: "hochzeitsfotograf jena", trackedId: "tk-1" },
      { text: "unbekannt", trackedId: null },
    ]);
    expect(result.pages).toEqual([
      { url: "https://a.example/x", pageId: "pg-1" },
      { url: "https://b.example/", pageId: null },
    ]);
  });

  it("has a day and an effect only when done", () => {
    const effect = {
      basis: "pages",
      clicks: {
        status: "no-data",
        before: null,
        after: null,
        deltaPercent: null,
      },
      position: { before: null, after: null },
      completeFrom: "2026-12-25",
    } as const;
    expect(dto({ status: "planned" }, { effect })).toMatchObject({
      doneOn: null,
      effect: null,
    });
    expect(dto({ status: "done" }, { effect }).effect).toEqual(effect);
  });

  it("reads a row written by an MCP client", () => {
    expect(
      dto({ status: null, priority: "?", evidence: { whatever: 1 } }),
    ).toMatchObject({ status: "planned", priority: null, evidence: null });
  });
});
