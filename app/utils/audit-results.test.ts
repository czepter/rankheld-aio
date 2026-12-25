import { describe, expect, it } from "vitest";

import type { AuditCheckSummary, AuditRunDto } from "../../shared/types/audit";
import {
  checkGroups,
  fixFirst,
  issuesView,
  nextSort,
  overviewAuditLine,
  pagesSearch,
  pagesView,
  runKpis,
  runSentence,
} from "./audit-results";

/** The key and its parameters, so that a test says what was asked for. */
const t = (key: string, params?: Record<string, string | number>) =>
  params ? `${key} ${JSON.stringify(params)}` : key;

const run = (values: Partial<AuditRunDto> = {}): AuditRunDto => ({
  cuid: "r1",
  status: "completed",
  stopReason: "finished",
  trigger: "manual",
  options: {
    startUrl: "https://example.com/",
    maxPages: 500,
    lighthouse: "off",
    renderJavascript: false,
    excludePaths: [],
  },
  startUrl: "https://example.com/",
  createdAt: "2026-12-04T13:02:00.000Z",
  startedAt: "2026-12-04T13:02:00.000Z",
  finishedAt: "2026-12-04T13:10:00.000Z",
  cancelRequestedAt: null,
  pagesCrawled: 412,
  pagesFailed: 0,
  urlsSkippedRobots: 0,
  urlsSkippedExcluded: 0,
  urlsDropped: 0,
  frontierRemaining: 0,
  renderedPages: 0,
  isComplete: true,
  blockReason: null,
  errorMessage: null,
  summary: null,
  prunedAt: null,
  ...values,
});

const judged = (
  bySeverity: { critical: number; warning: number; info: number },
  extra: Partial<NonNullable<AuditRunDto["summary"]>> = {},
): NonNullable<AuditRunDto["summary"]> => ({
  pages: 412,
  pagesFailed: 0,
  byResult: {},
  byStatusClass: {},
  maxClickDepth: 3,
  renderedPages: 0,
  durationMs: 1_000,
  avgResponseTimeMs: 320,
  findings: {
    total: bySeverity.critical + bySeverity.warning + bySeverity.info,
    bySeverity,
    byCheck: {},
  },
  ...extra,
});

const comparison = {
  previousRun: "r0",
  previousStartedAt: "2026-11-27T13:00:00.000Z",
  previousPages: 400,
  previousBySeverity: { critical: 5, warning: 10, info: 7 },
  totals: { new: 4, open: 10, fixed: 6, notRechecked: 0 },
  byCheck: {},
};

const check = (
  checkId: string,
  severity: AuditCheckSummary["severity"],
  count: number,
  values: Partial<AuditCheckSummary> = {},
): AuditCheckSummary => ({
  checkId,
  severity,
  count,
  new: null,
  open: null,
  fixed: null,
  clicks28d: null,
  ...values,
});

describe("numbers of a run", () => {
  it("shows no counts for a run that was never judged", () => {
    const kpis = runKpis(t, run());
    expect(kpis.map((kpi) => kpi.value)).toEqual(["412", "—", "—", "—", "—"]);
    expect(kpis.every((kpi) => !kpi.change)).toBe(true);
  });

  it("calls more findings worse and fewer better", () => {
    const summary = judged(
      { critical: 3, warning: 12, info: 7 },
      { comparison },
    );
    const [pages, critical, warning, info, time] = runKpis(t, run({ summary }));
    expect(pages).toMatchObject({ change: "+12", tone: "neutral" });
    expect(critical).toMatchObject({ change: "−2", tone: "better" });
    expect(warning).toMatchObject({ change: "+2", tone: "worse" });
    expect(info).toMatchObject({ change: "±0", tone: "neutral" });
    expect(time).toMatchObject({ value: "320", unit: "ms" });
  });

  it("names the comparison only when there is one", () => {
    expect(runSentence(t, run())).not.toContain("audit.run.compared");
    const summary = judged(
      { critical: 0, warning: 0, info: 0 },
      { comparison },
    );
    expect(runSentence(t, run({ summary }))).toContain("audit.run.compared");
    expect(runSentence(t, run({ isComplete: false }))).toMatch(
      /^audit\.run\.sentence /,
    );
  });
});

describe("a run that is not compared (RANKH-155)", () => {
  /** Plural-aware, as vue-i18n's `t(key, named, plural)`. */
  const tp = (
    key: string,
    params?: Record<string, string | number>,
    plural?: number,
  ) =>
    `${key}${plural === undefined ? "" : `#${plural}`}${params ? ` ${JSON.stringify(params)}` : ""}`;
  const skipped = {
    previousRun: "r0",
    previousStartedAt: "2026-12-08T09:00:00.000Z",
  };

  it.each(["cancelled", "blocked", "failed"] as const)(
    "shows no change and says why for a %s run",
    (status) => {
      const summary = judged(
        { critical: 0, warning: 1, info: 0 },
        { skippedComparison: skipped },
      );
      const ended = run({
        status,
        pagesCrawled: 4,
        isComplete: false,
        summary,
      });
      expect(runKpis(tp, ended).every((kpi) => kpi.change === null)).toBe(true);
      const sentence = runSentence(tp, ended);
      expect(sentence).not.toContain("audit.run.compared");
      expect(sentence).toContain(
        'audit.run.notCompared#4 {"pages":"4","date":"08.12.2026"}',
      );
    },
  );

  it("reads a comparison stored before the fix as no comparison", () => {
    const summary = judged(
      { critical: 0, warning: 0, info: 0 },
      { comparison },
    );
    const ended = run({ status: "cancelled", pagesCrawled: 1, summary });
    expect(runKpis(tp, ended).every((kpi) => kpi.change === null)).toBe(true);
    const sentence = runSentence(tp, ended, "en");
    expect(sentence).not.toContain("audit.run.compared");
    // One page: the singular; the date in the English format.
    expect(sentence).toContain(
      'audit.run.notCompared#1 {"pages":"1","date":"27/11/2026"}',
    );
  });

  it("says nothing about a comparison without an earlier run", () => {
    const summary = judged({ critical: 0, warning: 0, info: 0 });
    const ended = run({ status: "cancelled", pagesCrawled: 4, summary });
    expect(runSentence(tp, ended)).not.toContain("notCompared");
  });

  it("counts the change of a limited run where both runs looked", () => {
    const summary = judged(
      { critical: 0, warning: 10, info: 7 },
      {
        comparison: {
          ...comparison,
          changeBySeverity: { critical: -1, warning: 0, info: 0 },
        },
      },
    );
    const [, critical, warning] = runKpis(
      t,
      run({ isComplete: false, stopReason: "page_limit", summary }),
    );
    // Not 0 − 5: four of the five were on pages this run did not reach.
    expect(critical).toMatchObject({ change: "−1", tone: "better" });
    expect(warning).toMatchObject({ change: "±0", tone: "neutral" });
  });
});

describe("list of problems", () => {
  const checks = [
    check("a", "critical", 2, { new: 2, open: 0, fixed: 0 }),
    check("b", "warning", 9, { new: 0, open: 9, fixed: 1 }),
    // Everything it found last time is gone.
    check("c", "warning", 0, { new: 0, open: 0, fixed: 4 }),
  ];
  const all = { severity: null, change: null, byClicks: false } as const;

  it("groups by severity and drops what has nothing left", () => {
    const groups = checkGroups(checks, all);
    expect(groups.map((group) => group.severity)).toEqual([
      "critical",
      "warning",
    ]);
    expect(groups[1]).toMatchObject({ findings: 9 });
    expect(groups[1]!.checks.map((entry) => entry.checkId)).toEqual(["b"]);
  });

  it("filters by severity and by what is new", () => {
    expect(checkGroups(checks, { ...all, severity: "warning" }).length).toBe(1);
    const fresh = checkGroups(checks, { ...all, change: "new" });
    expect(fresh).toHaveLength(1);
    expect(fresh[0]).toMatchObject({ severity: "critical", findings: 2 });
  });

  it("is one list when ordered by clicks", () => {
    const [group, ...rest] = checkGroups(checks, { ...all, byClicks: true });
    expect(rest).toEqual([]);
    expect(group).toMatchObject({ severity: null, findings: 11 });
    expect(checkGroups([], { ...all, byClicks: true })).toEqual([]);
  });

  it("puts only found checks first", () => {
    expect(fixFirst(checks, 1).map((entry) => entry.checkId)).toEqual(["a"]);
    expect(fixFirst(checks)).toHaveLength(2);
  });

  it("reads only known values from the URL", () => {
    expect(
      issuesView({ severity: "loud", change: "fixed", order: "x" }),
    ).toEqual(all);
    expect(
      issuesView({ severity: "info", change: "new", order: "clicks" }),
    ).toEqual({ severity: "info", change: "new", byClicks: true });
  });
});

describe("pages of a run", () => {
  it("asks the server for what the URL says", () => {
    const view = pagesView({
      q: "shop",
      status: "4",
      words: "thin",
      missingAlt: "true",
      slow: "no",
      sort: "clicks",
      result: "nonsense",
    });
    expect(
      Object.fromEntries(new URLSearchParams(pagesSearch(view, 50))),
    ).toEqual({
      limit: "50",
      q: "shop",
      status: "4",
      words: "thin",
      missingAlt: "true",
      sort: "clicks",
      order: "desc",
      cursor: "50",
    });
  });

  it("reads the content filters the overview card links to", () => {
    const view = pagesView({
      noindex: "true",
      missingTitle: "true",
      missingDescription: "true",
      missingAlt: "false",
    });
    expect(view.filters).toEqual({
      noindex: true,
      missingTitle: true,
      missingDescription: true,
    });
  });

  it("keeps the order of the crawl without a sort", () => {
    expect(pagesSearch(pagesView({ dir: "asc" }), null)).toBe("limit=50");
  });

  it("starts texts upwards and numbers downwards, then turns", () => {
    const none = pagesView({});
    expect(nextSort(none, "url")).toEqual({ sort: "url", dir: "asc" });
    expect(nextSort(none, "words")).toEqual({ sort: "words", dir: "desc" });
    expect(
      nextSort(pagesView({ sort: "words", dir: "desc" }), "words"),
    ).toEqual({ sort: "words", dir: "asc" });
  });
});

describe("audit line of the OnPage overview", () => {
  it("speaks of the latest completed run", () => {
    const summary = judged({ critical: 3, warning: 12, info: 7 });
    const line = overviewAuditLine(t, [
      run({ cuid: "running", status: "running" }),
      run({ cuid: "done", summary }),
    ]);
    expect(line.cuid).toBe("done");
    expect(line.text).toContain("audit.overviewLine.counts");
  });

  it("claims no counts for an unjudged run and says when there is none", () => {
    expect(overviewAuditLine(t, [run()]).text).toContain(
      "audit.overviewLine.run",
    );
    expect(overviewAuditLine(t, [])).toEqual({
      cuid: null,
      text: "audit.overviewLine.none",
    });
  });
});
