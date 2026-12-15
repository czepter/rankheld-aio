import { describe, expect, it } from "vitest";

import type { MeasureDto, MeasureEffect } from "~~/shared/types/measures";

import { germanT, englishT } from "../test/locale-t";
import { effectLines, evidenceColumns, historyEntries } from "./measure-detail";

const effect = (
  clicks: Partial<MeasureEffect["clicks"]>,
  position: MeasureEffect["position"] = { before: 11, after: 8 },
): MeasureEffect => ({
  basis: "pages",
  clicks: {
    status: "complete",
    before: 40,
    after: 47,
    deltaPercent: 17.5,
    ...clicks,
  },
  position,
  completeFrom: "2026-12-29",
});

describe("effectLines", () => {
  it("shows both lines as pending until the 14 days are over", () => {
    const lines = effectLines(
      effect(
        { status: "pending", before: null, after: null, deltaPercent: null },
        {
          before: null,
          after: null,
        },
      ),
    );
    expect(lines.map((line) => [line.key, line.state])).toEqual([
      ["clicks", "pending"],
      ["position", "pending"],
    ]);
    expect(lines[0]!.completeFrom).toBe("2026-12-29");
  });

  it("writes a complete window with its change", () => {
    const [clicks, position] = effectLines(effect({}));
    expect(clicks).toMatchObject({
      state: "ready",
      partial: false,
      before: "40",
      after: "47",
      change: "+18 %",
      tone: "better",
    });
    expect(position).toMatchObject({
      state: "ready",
      before: "11",
      after: "8",
    });
  });

  it("marks a partial window and keeps the value", () => {
    const [clicks] = effectLines(effect({ status: "partial" }));
    expect(clicks).toMatchObject({ state: "ready", partial: true });
  });

  it("colours a drop as worse and prints English numbers", () => {
    const [clicks] = effectLines(
      effect({ before: 1200, after: 900, deltaPercent: -25 }),
      "en",
    );
    expect(clicks).toMatchObject({
      before: "1,200",
      change: "−25%",
      tone: "worse",
    });
  });

  it.each(["no-data", "no-property", "incomplete"] as const)(
    "has nothing to compare for %s",
    (status) => {
      const lines = effectLines(
        effect(
          { status, before: null, after: null, deltaPercent: null },
          {
            before: null,
            after: null,
          },
        ),
      );
      expect(lines.map((line) => line.state)).toEqual(["none", "none"]);
      expect(lines[0]!.before).toBe("–");
    },
  );

  it("has no position without both values", () => {
    const [, position] = effectLines(effect({}, { before: 6, after: null }));
    expect(position!.state).toBe("none");
  });
});

describe("evidenceColumns", () => {
  const evidence: NonNullable<MeasureDto["evidence"]> = {
    source: "page_comparison",
    comparisonId: "c1",
    trackedKeywordId: "k1",
    gapKey: "wordCount",
    area: "content",
    comparedAt: "2026-12-14T09:00:00.000Z",
    pages: [
      { domain: "beispiel-studio.de", rank: 7 },
      { domain: "rival-a.de", rank: 1 },
      { domain: "rival-b.de", rank: null },
    ],
    values: [420, 1840, 1260],
  };

  it("names the own page Du, the others by rank or domain, with formatted values", () => {
    expect(evidenceColumns(evidence, germanT)).toEqual([
      { label: "Du", value: "420", own: true, bad: false },
      { label: "Platz 1", value: "1.840", own: false, bad: false },
      { label: "rival-b.de", value: "1.260", own: false, bad: false },
    ]);
  });

  it("marks only the own value as bad, and only when the evidence says so", () => {
    const bad = evidenceColumns({ ...evidence, ownWorse: true }, germanT);
    expect(bad.map((column) => column.bad)).toEqual([true, false, false]);
    expect(
      evidenceColumns({ ...evidence, ownWorse: false }, germanT).some(
        (column) => column.bad,
      ),
    ).toBe(false);
  });

  it("follows the language", () => {
    expect(
      evidenceColumns(evidence, englishT, "en").map((c) => c.label),
    ).toEqual(["You", "Rank 1", "rival-b.de"]);
  });

  it("prints yes and no for flags and a dash for a missing value", () => {
    const columns = evidenceColumns(
      {
        ...evidence,
        gapKey: "imprint",
        values: [false, true, null],
        pages: evidence.pages,
      },
      germanT,
    );
    expect(columns.map((column) => column.value)).toEqual(["nein", "ja", "–"]);
  });
});

describe("historyEntries", () => {
  const base = {
    status: "planned",
    evidence: null,
    doneOn: null,
  } as Pick<MeasureDto, "status" | "evidence" | "doneOn"> as MeasureDto;

  it("says how it was created", () => {
    expect(historyEntries(base, "2026-12-14")).toEqual([
      { key: "created", day: "2026-12-14" },
    ]);
    expect(
      historyEntries({ ...base, status: "suggested" }, "2026-12-12")[0]!.key,
    ).toBe("suggested");
    expect(
      historyEntries(
        { ...base, evidence: {} as MeasureDto["evidence"] },
        "2026-12-14",
      )[0]!.key,
    ).toBe("createdFromComparison");
  });

  it("adds the day it was done", () => {
    expect(
      historyEntries(
        { ...base, status: "done", doneOn: "2026-12-15" },
        "2026-12-14",
      ),
    ).toEqual([
      { key: "created", day: "2026-12-14" },
      { key: "done", day: "2026-12-15" },
    ]);
  });
});
