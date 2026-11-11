import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  decisionWeeks,
  analyzeUnit,
  buildReport,
  condenseItems,
  createUnitDayCounter,
  decide,
  eraLabel,
  evaluateRoleCheck,
  isGotoUrl,
  isoWeek,
  ownItem,
  projectDomain,
  sampleEvents,
  signTestP,
  toDay,
  weekBounds,
  wilson,
} from "../../../../scripts/lib/serp-quality-metrics.mjs";
import { loadReportData } from "../../../../scripts/lib/serp-quality-queries.mjs";
import {
  renderJson,
  renderMarkdown,
} from "../../../../scripts/lib/serp-quality-render.mjs";
import { parseArgs } from "../../../../scripts/serp-quality-report.mjs";
import {
  ownItemForDomain,
  isGotoUrl as originalIsGotoUrl,
} from "#server/workers/lib/serp/dataforseo";
import { projectDomain as originalProjectDomain } from "../constants";

const ROOT = process.cwd();

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

type Raw = {
  rank: number;
  url: string;
  domain: string;
  title: string;
};

/** Ten fillers on ranks 1..16 plus the own domain at `own` (null = absent). */
function serp(own: number | null, fillers = 16): Raw[] {
  const items: Raw[] = [];
  for (let rank = 1; rank <= fillers; rank += 1) {
    if (rank === own) continue;
    items.push({
      rank,
      url: `https://f${rank}.example/`,
      domain: `f${rank}.example`,
      title: "t",
    });
  }
  if (own !== null) {
    items.push({
      rank: own,
      url: "https://own.example/page",
      domain: "own.example",
      title: "t",
    });
  }
  return items;
}

function dayOf(
  date: string,
  items: Raw[],
  extra: Record<string, unknown> = {},
) {
  return toDay({
    date,
    status: "ok",
    depthRequested: 20,
    depthFetched: 20,
    retryCount: 0,
    measurementTaskId: `task-${date}`,
    rankingTaskId: `task-${date}`,
    items,
    hasRanking: true,
    ...extra,
  });
}

/** `owns[i]` = own rank on day i (null = absent), starting at `start`. */
function series(
  start: string,
  owns: Array<number | null>,
  extra: (index: number) => Record<string, unknown> = () => ({}),
) {
  return owns.map((own, i) => {
    const date = addDaysLocal(start, i);
    return dayOf(date, serp(own === null ? null : own, 16), extra(i));
  });
}

function addDaysLocal(date: string, n: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const OWN = [{ domain: "own.example", projectCuids: ["p1"] }];

function analyze(days: ReturnType<typeof dayOf>[], period = {}) {
  return analyzeUnit({
    serpKeywordId: 1,
    keyword: "kw",
    days,
    domains: OWN,
    period,
  });
}

function kinds(result: ReturnType<typeof analyze>) {
  return result.tripel
    .filter((r) => r.excluded === null)
    .map((r) => [r.date, r.domains[0]?.kind ?? null] as const)
    .filter(([, kind]) => kind !== null);
}

const FLAT = (n: number, rank = 12) => Array<number | null>(n).fill(rank);

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

describe("ISO weeks", () => {
  it("handles the year boundary", () => {
    expect(isoWeek("2026-12-28")).toBe("2026-W53");
    expect(isoWeek("2027-01-03")).toBe("2026-W53");
    expect(isoWeek("2027-01-04")).toBe("2027-W01");
    expect(isoWeek("2024-12-30")).toBe("2025-W01");
    expect(isoWeek("2021-01-03")).toBe("2020-W53");
    expect(isoWeek("2026-10-19")).toBe("2026-W43");
  });

  it("round-trips weekBounds", () => {
    expect(weekBounds("2026-W43")).toEqual({
      start: "2026-10-19",
      end: "2026-10-25",
    });
    expect(weekBounds("2026-W53")).toEqual({
      start: "2026-12-28",
      end: "2027-01-03",
    });
  });

  it("labels a week that spans an era change", () => {
    expect(eraLabel("2026-W41")).toBe("Altzeit → Messdiagnose");
    expect(eraLabel("2026-W44")).toBe("ab Recheck 15.10.");
  });

  it("selects complete decision weeks, at most eight", () => {
    expect(decisionWeeks("2026-10-19", "2026-11-10")).toEqual([
      "2026-W43",
      "2026-W44",
      "2026-W45",
    ]);
    // not a Monday: the first complete week starts later
    expect(decisionWeeks("2026-10-20", "2026-11-10")).toEqual([
      "2026-W44",
      "2026-W45",
    ]);
    expect(decisionWeeks("2026-01-05", "2026-12-31")).toHaveLength(8);
  });
});

// ---------------------------------------------------------------------------
// Zacken
// ---------------------------------------------------------------------------

describe("Zacke boundaries", () => {
  const start = "2026-10-19";
  const withMiddle = (b: number, c = 12) => {
    const owns = FLAT(14);
    owns[6] = b;
    owns[7] = c;
    return owns;
  };

  it("counts a jump of 3, not of 2", () => {
    expect(kinds(analyze(series(start, withMiddle(15))))).toEqual([
      ["2026-10-25", "zacke_down"],
    ]);
    expect(kinds(analyze(series(start, withMiddle(14))))).toEqual([]);
  });

  it("counts the upward direction", () => {
    const owns = FLAT(14, 15);
    owns[6] = 12;
    owns[7] = 15;
    expect(kinds(analyze(series(start, owns)))).toEqual([
      ["2026-10-25", "zacke_up"],
    ]);
  });

  it("requires the return to be within 1 place", () => {
    // a = 12, b = 15, c = 13 returns; c = 14 does not
    expect(kinds(analyze(series(start, withMiddle(15, 13)))).length).toBe(1);
    expect(kinds(analyze(series(start, withMiddle(15, 14)))).length).toBe(0);
  });

  it("counts every day of an oscillation", () => {
    const owns = Array.from({ length: 12 }, (_, i) => (i % 2 ? 15 : 12));
    const found = kinds(analyze(series(start, owns)));
    expect(found).toHaveLength(10);
    expect(new Set(found.map(([, kind]) => kind))).toEqual(
      new Set(["zacke_down", "zacke_up"]),
    );
  });

  it("marks stable keywords and URL changes", () => {
    const days = series(start, withMiddle(15));
    const spike = analyze(days).tripel.find((r) => r.date === "2026-10-25")!;
    expect(spike.domains[0]!.stable).toBe(true);
    expect(spike.domains[0]!.urlChanged).toBe(false);
  });
});

describe("Ausfall-Zacke (descriptive, before the miss recheck only)", () => {
  const gapAt = (index: number, rank: number) => {
    const owns = FLAT(12, rank);
    owns[index] = null;
    return owns;
  };

  it("counts a gap on ok days before 15.10. at the depth edge", () => {
    // 2026-10-07 + 3 = 10-10, before the recheck
    const at18 = analyze(series("2026-10-07", gapAt(3, 18)));
    expect(kinds(at18)).toEqual([["2026-10-10", "ausfall"]]);
    // 19 > depth 20 - 2: a gap does not prove a jump of 3
    expect(kinds(analyze(series("2026-10-07", gapAt(3, 19))))).toEqual([]);
  });

  it("does not count it after the recheck", () => {
    expect(kinds(analyze(series("2026-10-19", gapAt(3, 12))))).toEqual([]);
  });

  it("does not count it on legacy rows or partial measurements", () => {
    const legacy = series("2026-10-01", gapAt(3, 12), () => ({
      status: null,
      depthRequested: null,
    }));
    expect(kinds(analyze(legacy))).toEqual([]);
    const partial = series("2026-10-07", gapAt(3, 12), (i) =>
      i === 3 ? { status: "partial" } : {},
    );
    expect(kinds(analyze(partial))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Exclusions
// ---------------------------------------------------------------------------

describe("exclusions", () => {
  const start = "2026-10-19";
  const reasons = (days: ReturnType<typeof dayOf>[]) =>
    analyze(days).tripel.map((r) => r.excluded);

  it("excludes the edges and a calendar gap as `gap`", () => {
    const days = series(start, FLAT(14)).filter((_, i) => i !== 6);
    const result = reasons(days);
    expect(result.filter((r) => r === "gap")).toHaveLength(2 + 2);
  });

  it("excludes a partial day and its two neighbours as `status`", () => {
    const days = series(start, FLAT(14), (i) =>
      i === 6 ? { status: "partial" } : {},
    );
    expect(reasons(days).filter((r) => r === "status")).toHaveLength(3);
  });

  it("excludes goto items and mismatching task ids once each", () => {
    const goto = series(start, FLAT(14)).map((d, i) =>
      i === 6
        ? {
            ...d,
            ...toDay({
              date: d.date,
              status: "ok",
              depthRequested: 20,
              hasRanking: true,
              items: [
                {
                  rank: 1,
                  url: "https://www.google.com/goto?url=abc",
                  domain: "google.com",
                  title: "t",
                },
              ],
            }),
          }
        : d,
    );
    expect(reasons(goto).filter((r) => r === "goto")).toHaveLength(3);

    const mismatch = series(start, FLAT(14), (i) =>
      i === 6 ? { rankingTaskId: "other-task" } : {},
    );
    expect(reasons(mismatch).filter((r) => r === "task_mismatch")).toHaveLength(
      3,
    );
  });

  it("applies the reasons in order: status before goto", () => {
    const days = series(start, FLAT(14), (i) =>
      i === 6 ? { status: "partial", rankingTaskId: "other" } : {},
    );
    const result = reasons(days);
    expect(result.filter((r) => r === "task_mismatch")).toHaveLength(0);
    expect(result.filter((r) => r === "status")).toHaveLength(3);
  });

  it("drops a keyword with fewer than 7 evaluable tripel", () => {
    const result = analyze(series(start, FLAT(8)));
    expect(result.tripel.filter((r) => r.excluded === null)).toHaveLength(0);
    expect(result.tripel.filter((r) => r.excluded === "too_few")).toHaveLength(
      6,
    );
    expect(
      analyze(series(start, FLAT(9))).tripel.some((r) => r.excluded === null),
    ).toBe(true);
  });

  it("limits analysis to the period but still sees neighbours", () => {
    const result = analyze(series(start, FLAT(14)), {
      from: "2026-10-22",
      to: "2026-10-26",
    });
    expect(result.tripel.map((r) => r.date)).toEqual([
      "2026-10-22",
      "2026-10-23",
      "2026-10-24",
      "2026-10-25",
      "2026-10-26",
    ]);
    expect(result.tripel.every((r) => r.excluded === "too_few")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// SERP anomaly (M6)
// ---------------------------------------------------------------------------

describe("SERP anomaly", () => {
  const start = "2026-10-19";

  function withMiddle(middle: Raw[]) {
    const days = series(start, FLAT(14, 17));
    days[6] = dayOf(days[6]!.date, middle);
    return analyze(days);
  }

  it("does not flag a single real movement", () => {
    // f5 jumps to rank 2, f2..f4 shift down by one
    const moved = serp(17).map((item) => {
      if (item.rank === 5) return { ...item, rank: 2 };
      if (item.rank >= 2 && item.rank <= 4)
        return { ...item, rank: item.rank + 1 };
      return item;
    });
    const spike = withMiddle(moved).tripel.find(
      (r) => r.date === "2026-10-25",
    )!;
    expect(spike.m6).toMatchObject({ anomalous: false });
  });

  it("flags a SERP that lost page 2", () => {
    const shortened = serp(17).filter((item) => item.rank <= 10);
    const spike = withMiddle(shortened).tripel.find(
      (r) => r.date === "2026-10-25",
    )!;
    expect(spike.m6?.anomalous).toBe(true);
    expect(spike.m6?.deviating).toBe(7);
  });

  it("has no tripel under 5 comparison domains", () => {
    const days = series("2026-10-19", FLAT(14, 3)).map((d) =>
      dayOf(d.date, serp(3, 4)),
    );
    const result = analyze(days);
    const evaluable = result.tripel.filter((r) => r.excluded === null);
    expect(evaluable.length).toBeGreaterThan(0);
    expect(evaluable.every((r) => r.m6 === null)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// M1, M2, M3, M4
// ---------------------------------------------------------------------------

describe("unit-day counters", () => {
  it("counts statuses, placeholders, depth and retries", () => {
    const counter = createUnitDayCounter();
    const row = (over: Record<string, unknown>) => ({
      date: "2026-10-20",
      status: "ok",
      depthRequested: 20,
      depthFetched: 20,
      retryCount: 0,
      providerTaskId: "t",
      ...over,
    });
    counter.add(row({}));
    counter.add(row({ status: "partial", depthFetched: 10, retryCount: 2 }));
    counter.add(
      row({ status: "failed", depthFetched: 0, providerTaskId: null }),
    );
    counter.add(row({ status: "failed", depthFetched: 0 }));
    counter.add(row({ status: "ok", retryCount: 5 }));
    counter.add(
      row({
        status: "unknown_legacy",
        depthRequested: null,
        depthFetched: null,
        retryCount: null,
      }),
    );
    // contradiction: ok although the depth fell short
    counter.add(row({ depthFetched: 10 }));

    const [week] = counter.result();
    expect(week).toMatchObject({
      week: "2026-W43",
      total: 7,
      status: { ok: 3, partial: 1, failed: 2, unknown_legacy: 1 },
      failedWithoutRun: 1,
      measured: 6,
      short: 4,
      inconsistent: 1,
    });
    expect(week!.retries.ok).toEqual([2, 0, 0, 1]);
    expect(week!.retries.partial).toEqual([0, 0, 1, 0]);
    expect(week!.retries).not.toHaveProperty("unknown_legacy");
  });

  it("flags `ok` without page 2 and leaves out shallow or non-ok days", () => {
    const base = series("2026-10-19", FLAT(3, 4));
    const noPage2 = base.map((d) => ({ ...d, maxRank: 8 }));
    const deep = base.map((d) => ({ ...d, maxRank: 18 }));
    const shallow = base.map((d) => ({ ...d, maxRank: 8, depthRequested: 10 }));
    const partial = base.map((d) => ({ ...d, maxRank: 8, status: "partial" }));
    const count = (days: typeof base) =>
      analyze(days).m3.filter((e) => e.noPageTwo).length;
    expect(count(noPage2)).toBe(3);
    expect(count(deep)).toBe(0);
    expect(analyze(shallow).m3).toHaveLength(0);
    expect(analyze(partial).m3).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Statistics and decision
// ---------------------------------------------------------------------------

describe("statistics", () => {
  it("computes the Wilson interval", () => {
    expect(wilson(0, 400).high).toBeCloseTo(3.841459 / 403.841459, 6);
    expect(wilson(0, 400).low).toBeCloseTo(0, 12);
    expect(wilson(10, 100).low).toBeCloseTo(0.0552, 3);
    expect(wilson(10, 100).high).toBeCloseTo(0.1744, 3);
    expect(wilson(0, 0)).toEqual({ rate: null, low: null, high: null });
  });

  it("computes the one-sided sign test", () => {
    expect(signTestP(5, 0)).toBeCloseTo(1 / 32, 10);
    expect(signTestP(0, 5)).toBe(1);
    expect(signTestP(3, 3)).toBeCloseTo(42 / 64, 10);
    expect(signTestP(0, 0)).toBe(1);
  });

  it("spreads a sample deterministically", () => {
    const events = Array.from({ length: 50 }, (_, i) => ({
      kind: "zacke_down",
      serpKeywordId: i,
      date: `2026-10-${String(10 + (i % 15)).padStart(2, "0")}`,
    }));
    const a = sampleEvents(events, 20);
    expect(a).toHaveLength(20);
    expect(sampleEvents([...events].reverse(), 20)).toEqual(a);
  });
});

describe("decision", () => {
  const input = (over: Partial<Parameters<typeof decide>[0]> = {}) => ({
    unitDays: 1000,
    anomalies: 0,
    n: 1000,
    down: 3,
    up: 3,
    ...over,
  });

  it("is undecidable below 400 unit-days or keyword-days", () => {
    expect(decide(input({ unitDays: 399 })).result).toBe("undecidable");
    expect(decide(input({ n: 399 })).result).toBe("undecidable");
  });

  it("builds on S", () => {
    const d = decide(input({ anomalies: 20 }));
    expect(d).toMatchObject({ result: "build", trigger: "S" });
  });

  it("builds on U only together with the sign test", () => {
    expect(decide(input({ down: 40, up: 10 }))).toMatchObject({
      result: "build",
      trigger: "U",
    });
    // U = 1.0 % but p = 1/16
    const d = decide(input({ unitDays: 400, n: 400, down: 4, up: 0 }));
    expect(d.u).toBeCloseTo(0.01, 10);
    expect(d.result).toBe("observe");
  });

  it("does not build when both intervals stay low", () => {
    expect(decide(input()).result).toBe("no_build");
  });

  it("observes in between", () => {
    expect(decide(input({ anomalies: 8 })).result).toBe("observe");
  });

  it("ignores the failure jump: A is not an input", () => {
    const a = decide(input());
    const b = decide({ ...input(), ausfall: 999 } as never);
    expect(b.result).toBe(a.result);
    expect(b.trigger).toBe(a.trigger);
  });
});

// ---------------------------------------------------------------------------
// Parity with the original code
// ---------------------------------------------------------------------------

describe("parity with the server implementation", () => {
  it("projectDomain", () => {
    for (const value of [
      "https://www.Example.com/path?q=1",
      "http://sub.example.co.uk",
      "example.com",
      "www.example.com/blog",
      "https://example.com:8443/",
      "HTTPS://WWW.EXAMPLE.DE",
      "not a url at all",
      "",
    ]) {
      expect(projectDomain(value)).toBe(originalProjectDomain(value));
    }
  });

  it("isGotoUrl", () => {
    for (const value of [
      "https://www.google.com/goto?url=https%3A%2F%2Fa.de",
      "https://google.de/goto?url=x",
      "https://google.co.uk/goto?url=x",
      "/goto?url=x",
      "https://third-party.example/goto?url=x",
      "https://www.google.com/search?q=goto",
      "https://example.com/",
      "",
    ]) {
      expect(isGotoUrl(value)).toBe(originalIsGotoUrl(value));
    }
  });

  it("ownItem against ownItemForDomain", () => {
    let seed = 7;
    const next = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed;
    };
    const hosts = [
      "example.com",
      "www.example.com",
      "blog.example.com",
      "a.b.example.com",
      "notexample.com",
      "example.com.evil.org",
      "Other.DE",
      "www.other.de",
    ];
    for (let round = 0; round < 200; round += 1) {
      const items = Array.from({ length: 1 + (next() % 12) }, (_, i) => {
        const host = hosts[next() % hosts.length]!;
        return {
          rank: 1 + (next() % 20),
          url: `https://${host}/${i}`,
          domain: host,
          title: "t",
        };
      });
      const condensed = condenseItems(items);
      for (const domain of [
        "example.com",
        "www.Example.com",
        "other.de",
        "none.io",
      ]) {
        const original = ownItemForDomain(items, domain);
        const copy = ownItem(condensed.items, domain);
        expect(copy?.rank ?? null).toBe(original?.rank ?? null);
        expect(copy?.url ?? null).toBe(original?.url ?? null);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Safety
// ---------------------------------------------------------------------------

describe("role check", () => {
  it("accepts only the read-only role without write privilege", () => {
    expect(
      evaluateRoleCheck({ role: "rankheld_agent_ro", canWrite: false }).ok,
    ).toBe(true);
    expect(evaluateRoleCheck({ role: "rankheld", canWrite: false }).ok).toBe(
      false,
    );
    expect(
      evaluateRoleCheck({ role: "rankheld_agent_ro", canWrite: true }).ok,
    ).toBe(false);
    expect(
      evaluateRoleCheck({ role: "rankheld_agent_ro", canWrite: null }).ok,
    ).toBe(false);
    expect(evaluateRoleCheck(undefined).ok).toBe(false);
  });
});

type FakeRow = Record<string, unknown>;

function fakeClient(options: { role?: string; canWrite?: boolean } = {}) {
  const queries: string[] = [];
  const begins: string[] = [];
  const tx = (strings: TemplateStringsArray) => {
    const text = strings.join("?");
    queries.push(text);
    let rows: FakeRow[] = [];
    if (text.includes("current_user")) {
      rows = [
        {
          role: options.role ?? "rankheld_agent_ro",
          can_write: options.canWrite ?? false,
        },
      ];
    } else if (text.includes("union all")) {
      rows = fakeUnitDays();
    } else if (text.includes("from tracked_keywords")) {
      rows = [
        {
          serp_keyword_id: 1,
          keyword: "kw",
          root_url: "https://www.own.example/",
          project_cuid: "p1",
        },
      ];
    } else if (text.includes("full outer join")) {
      rows = fakeStream();
    }
    const promise = Promise.resolve(rows) as Promise<FakeRow[]> & {
      cursor: () => AsyncIterable<FakeRow[]>;
    };
    promise.cursor = () =>
      (async function* () {
        yield rows;
      })();
    return promise;
  };
  const sql = {
    begin: (opts: string, fn: (t: typeof tx) => unknown) => {
      begins.push(opts);
      return fn(tx);
    },
  };
  return { sql, queries, begins };
}

function fakeUnitDays(): FakeRow[] {
  return Array.from({ length: 12 }, (_, i) => ({
    serp_keyword_id: 1,
    date: addDaysLocal("2026-10-19", i),
    status: "ok",
    depth_requested: 20,
    depth_fetched: 20,
    retry_count: 0,
    provider_task_id: `task-${i}`,
  }));
}

function fakeStream(): FakeRow[] {
  return Array.from({ length: 12 }, (_, i) => ({
    serp_keyword_id: 1,
    date: addDaysLocal("2026-10-19", i),
    status: "ok",
    depth_requested: 20,
    depth_fetched: 20,
    retry_count: 0,
    measurement_task_id: `task-${i}`,
    ranking_task_id: `task-${i}`,
    items: serp(i === 6 ? 15 : 12),
    has_ranking: true,
  }));
}

describe("loadReportData with a fake client", () => {
  const options = { from: null, to: null, decisionFrom: "2026-10-19" };

  it("runs every query inside one read-only transaction", async () => {
    const { sql, queries, begins } = fakeClient();
    await loadReportData(sql, options);
    expect(begins).toHaveLength(1);
    expect(begins[0]).toMatch(/read only/);
    expect(begins[0]).toMatch(/repeatable read/);
    expect(queries.length).toBeGreaterThanOrEqual(4);
    for (const text of queries) {
      expect(text.trim()).toMatch(/^(select|with)\b/i);
    }
  });

  it("stops before the first data query when the role is wrong", async () => {
    for (const bad of [{ role: "rankheld" }, { canWrite: true }]) {
      const { sql, queries } = fakeClient(bad);
      await expect(loadReportData(sql, options)).rejects.toThrow(
        /Abbruch vor der ersten Datenabfrage/,
      );
      expect(queries).toHaveLength(1);
    }
  });

  it("produces the report from fixtures, as markdown and as json", async () => {
    const { sql } = fakeClient();
    const report = await loadReportData(sql, options);
    const markdown = renderMarkdown(report);
    expect(markdown).toContain("2026-W43");
    expect(markdown).toContain("## Ausschlüsse");
    expect(markdown).toContain("## Entscheidung");
    expect(markdown).toContain("## Stichprobe");
    expect(markdown).toContain("NICHT ENTSCHEIDBAR");
    expect(markdown).toContain("Untergrenze");
    expect(markdown).toContain("Indiz");
    const parsed = JSON.parse(renderJson(report));
    expect(parsed.decision.result).toBe("undecidable");
    expect(parsed.weekly[0].week).toBe("2026-W43");
    expect(parsed.samples.zacken[0]).toMatchObject({
      serpKeywordId: 1,
      projectCuids: ["p1"],
      kind: "zacke_down",
    });
  });

  it("yields each of the four decisions from buildReport fixtures", () => {
    const unitsWith = (
      anomalous: number,
      total: number,
      down: number,
      up: number,
    ) => {
      const tripel = Array.from({ length: total }, (_, i) => ({
        serpKeywordId: i,
        keyword: "k",
        date: "2026-10-20",
        week: "2026-W43",
        excluded: null,
        allOk: true,
        m6: { size: 10, deviating: 0, anomalous: i < anomalous },
        domains: [
          {
            domain: "d",
            projectCuids: ["p"],
            a: 5,
            b: 5,
            c: 5,
            evaluable: true,
            kind: i < down ? "zacke_down" : i >= total - up ? "zacke_up" : null,
            stable: false,
            urlChanged: false,
          },
        ],
      }));
      return [{ tripel, m3: [] }];
    };
    const result = (units: ReturnType<typeof unitsWith>) =>
      buildReport({
        units,
        unitDayWeeks: [],
        options: { decisionFrom: "2026-10-19", asOf: "2026-11-10" },
      }).decision.result;
    expect(result(unitsWith(0, 100, 0, 0))).toBe("undecidable");
    expect(result(unitsWith(20, 1000, 0, 0))).toBe("build");
    expect(result(unitsWith(0, 1000, 3, 3))).toBe("no_build");
    expect(result(unitsWith(8, 1000, 0, 0))).toBe("observe");
  });
});

describe("command line", () => {
  it("parses arguments and rejects bad ones", () => {
    expect(parseArgs([])).toEqual({
      from: null,
      to: null,
      decisionFrom: "2026-10-19",
      format: "md",
    });
    expect(parseArgs(["--from=2026-10-01", "--format=json"])).toMatchObject({
      from: "2026-10-01",
      format: "json",
    });
    expect(() => parseArgs(["--from=2026-13-01"])).toThrow();
    expect(() => parseArgs(["--format=xml"])).toThrow();
    expect(() => parseArgs(["--unknown=1"])).toThrow();
    expect(() => parseArgs(["positional"])).toThrow();
  });

  it("exits non-zero without AGENT_DATABASE_URL and without connecting", () => {
    const empty = mkdtempSync(join(tmpdir(), "serp-quality-"));
    try {
      const run = spawnSync(
        process.execPath,
        [resolve(ROOT, "scripts/serp-quality-report.mjs")],
        {
          cwd: empty,
          // DATABASE_URL is deliberately present: it must be ignored
          env: {
            PATH: process.env.PATH ?? "",
            DATABASE_URL: "postgres://nobody:nobody@127.0.0.1:1/none",
          },
          encoding: "utf8",
          timeout: 20_000,
        },
      );
      expect(run.status).toBe(1);
      expect(run.stderr).toContain("AGENT_DATABASE_URL fehlt");
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// Static: the report must not be able to write or reach the application db
// ---------------------------------------------------------------------------

describe("static guarantees", () => {
  const files = [
    "scripts/serp-quality-report.mjs",
    "scripts/lib/serp-quality-queries.mjs",
    "scripts/lib/serp-quality-metrics.mjs",
    "scripts/lib/serp-quality-render.mjs",
  ];
  const sources = files.map((file) => ({
    file,
    text: readFileSync(resolve(ROOT, file), "utf8"),
  }));

  const withoutComments = (text: string) =>
    text
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split("\n")
      .filter((line) => !line.trim().startsWith("//"))
      .join("\n");

  it("has no unsafe SQL, application imports, file access or DATABASE_URL", () => {
    for (const { file, text } of sources) {
      expect(text, file).not.toMatch(/sql\.unsafe/);
      expect(text, file).not.toMatch(/#server\//);
      expect(text, file).not.toMatch(/node:fs/);
      expect(text, file).not.toMatch(/(?<!AGENT_)DATABASE_URL/);
      expect(text, file).not.toMatch(/process\.env\.DATABASE/);
    }
  });

  it("contains no write or DDL keyword outside comments and the privilege string", () => {
    for (const { file, text } of sources) {
      const code = withoutComments(text).replace(
        /INSERT, UPDATE, DELETE, TRUNCATE/g,
        "",
      );
      expect(code, file).not.toMatch(
        /\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE|GRANT)\b/i,
      );
    }
  });
});
