import { describe, expect, it } from "vitest";

import { germanT } from "../../../app/test/locale-t";
import type { PageComparisonDto } from "../../types/page-comparison";
import { buildColumns, progressPct } from "../page-comparison-columns";

const page = (slot: number, over: Record<string, unknown> = {}) => ({
  slot,
  role: slot === 0 ? "own" : "rival",
  domain: ["beispiel-studio.de", "mitbewerber-a.de", "mitbewerber-b.de"][slot],
  path: "/x/",
  status: "done",
  statusReason: null,
  lighthouseRunsDone: 0,
  lighthouseRunsTotal: 3,
  serp: { rank: [19, 1, 2][slot] },
  score: { total: [38, 86, 64][slot] },
  signals: {},
  ...over,
});

const cmp = (status: string, pages: unknown[]) =>
  ({ status, pages }) as unknown as PageComparisonDto;

describe("buildColumns", () => {
  it("builds three columns with colours, score and rank text", () => {
    const columns = buildColumns(
      cmp("done", [page(0), page(1), page(2)]),
      germanT,
    );
    expect(columns.map((c) => c.color)).toEqual(["blue", "orange", "grey"]);
    expect(columns[0]).toMatchObject({
      isOwn: true,
      scoreText: "38",
      rankText: "Platz 19",
      subText: "von 100 · Platz 19",
    });
    expect(columns[2]!.isOwn).toBe(false);
  });

  it("builds two columns for one rival and never invents a third", () => {
    expect(buildColumns(cmp("done", [page(0), page(1)]), germanT)).toHaveLength(
      2,
    );
  });

  it("shows a dash and only the rank without a score", () => {
    const [own] = buildColumns(
      cmp("done", [page(0, { score: null, serp: { rank: null } })]),
      germanT,
    );
    expect(own).toMatchObject({
      scoreText: "–",
      subText: "nicht in den Top 20",
    });
  });

  it("says what a running page does, in place of score and rank", () => {
    const columns = buildColumns(
      cmp("running", [
        page(0, { status: "done", score: null }),
        page(1, { status: "lighthouse", lighthouseRunsDone: 1, score: null }),
        page(2, { status: "queued", score: null }),
      ]),
      germanT,
    );
    expect(columns.map((c) => c.subText)).toEqual([
      "Fertig",
      "Lighthouse läuft",
      "Wartet",
    ]);
    expect(columns.every((c) => c.scoreText === "–")).toBe(true);
  });

  it("flags blocked and failed pages", () => {
    const [blocked, failed] = buildColumns(
      cmp("partial", [
        page(0, { status: "blocked", statusReason: "http_403", signals: null }),
        page(1, { status: "failed", signals: null }),
      ]),
      germanT,
    );
    expect(blocked).toMatchObject({
      blocked: true,
      reasonKind: "blocked",
      statusReason: "http_403",
      read: false,
    });
    expect(failed).toMatchObject({ blocked: false, reasonKind: "failed" });
  });
});

describe("progressPct", () => {
  const at = (status: string, done = 0, total = 3) =>
    progressPct({
      status: status as never,
      lighthouseRunsDone: done,
      lighthouseRunsTotal: total,
    });

  it("grows with the phase", () => {
    expect(at("queued")).toBe(0);
    expect(at("fetching")).toBe(20);
    expect(at("lighthouse", 0)).toBe(40);
    expect(at("lighthouse", 1)).toBe(60);
    expect(at("lighthouse", 3)).toBe(100);
    expect(at("done")).toBe(100);
    expect(at("blocked")).toBe(100);
    expect(at("failed")).toBe(100);
  });

  it("copes with no planned runs", () => {
    expect(at("lighthouse", 0, 0)).toBe(40);
  });
});
