/**
 * Judges the pages of a run by the registry. The same pages always give the
 * same findings, and a second evaluation replaces the first.
 */

import * as findingRepo from "#server/repositories/audit-finding.repo";
import type { NewAuditFinding } from "#server/repositories/audit-finding.repo";
import * as stateRepo from "#server/repositories/audit-page-state.repo";
import * as pageRepo from "#server/repositories/audit-page.repo";
import * as runRepo from "#server/repositories/audit-run.repo";
import type { AuditRunRow } from "#server/repositories/audit-run.repo";

import { maxRenderedPages } from "../limits";
import { loadTargetFacts, targetKey, type TargetFacts } from "./target-facts";
import {
  BODY_CHECKS,
  GRAPH_CHECKS,
  GROUP_CHECKS,
  judgePage,
  PAGE_STATE_CHECKS,
  redirectPaths,
  RUN_CHECKS,
  traitsOf,
  uncheckedGraphChecks,
  wasReached,
  WHOLE_DOCUMENT_CHECKS,
  type DuplicateColumn,
  type FindingValue,
  type RunFacts,
} from "./registry";
import { BROKEN_TARGETS_KEPT, DUPLICATE_OTHERS_KEPT } from "./thresholds";

import type {
  AuditChange,
  AuditComparison,
  AuditFindingCounts,
  AuditSeverity,
  AuditSkippedComparison,
} from "~~/shared/types/audit";

const PAGE_BATCH = 1_000;

export type Evaluation = {
  findings: AuditFindingCounts;
  comparison?: AuditComparison;
  skippedComparison?: AuditSkippedComparison;
  /** Set when the run recorded a traffic light per page. */
  judgedChecks?: string[];
};

async function runFacts(run: AuditRunRow): Promise<RunFacts> {
  const results = await pageRepo.countByResult(run.id);
  return {
    stopReason: run.stopReason,
    waitedMs: run.waitedMs,
    durationMs:
      run.startedAt && run.finishedAt
        ? run.finishedAt.getTime() - run.startedAt.getTime()
        : 0,
    pagesCrawled: run.pagesCrawled,
    refused:
      results.find((row) => row.crawlResult === "rate_limited")?.total ?? 0,
    frontierRemaining: run.frontierRemaining,
    maxPages: run.options.maxPages,
    renderJavascript: run.options.renderJavascript,
    renderedPages: run.renderedPages,
    renderCap: maxRenderedPages(),
  };
}

async function writeFindings(
  run: AuditRunRow,
  facts: RunFacts,
  targets: TargetFacts,
  tx: findingRepo.AuditFindingExecutor,
): Promise<stateRepo.NewAuditPageState[]> {
  let pending: NewAuditFinding[] = [];
  /** Per reached page; findings move a check out of `unchecked`. */
  const states = new Map<
    number,
    {
      url: string;
      unchecked: Set<string>;
      raised: Map<string, AuditSeverity>;
    }
  >();
  const add = async (
    checkId: string,
    severity: AuditSeverity,
    page: { id: number; url: string } | null,
    value: FindingValue,
    groupKey?: string,
  ) => {
    if (page) states.get(page.id)?.raised.set(checkId, severity);
    pending.push({
      runId: run.id,
      projectId: run.projectId,
      checkId,
      severity,
      auditPageId: page?.id ?? null,
      url: page?.url ?? run.startUrl,
      value,
      groupKey: groupKey ?? null,
    });
    if (pending.length >= PAGE_BATCH) await flush();
  };
  const flush = async () => {
    await findingRepo.insertMany(pending, tx);
    pending = [];
  };

  /** Content pages by the keyword and place they are meant for. */
  const meantFor = new Map<string, { id: number; url: string }[]>();

  // Page rules, and who can be part of a group. Only ids are kept.
  const eligible: Record<DuplicateColumn, number[]> = {
    title: [],
    metaDescription: [],
    contentHash: [],
  };
  let cursor: number | undefined;
  for (;;) {
    const pages = await pageRepo.listByRun(
      run.id,
      { cursor, limit: PAGE_BATCH },
      tx,
    );
    for (const row of pages) {
      const page = targets.enrich(row);
      const { findings, groups, unchecked } = judgePage(page);
      if (page.target && traitsOf(page).content) {
        const key = targetKey(page.target);
        const members = meantFor.get(key) ?? [];
        meantFor.set(key, members);
        members.push({ id: page.id, url: page.url });
      }
      if (wasReached(page)) {
        states.set(page.id, {
          url: page.url,
          unchecked: new Set([
            ...unchecked,
            ...uncheckedGraphChecks(page, orphanRun(run)),
          ]),
          raised: new Map(),
        });
      }
      for (const { checkId, severity, value } of findings) {
        await add(checkId, severity, page, value);
      }
      for (const column of groups) eligible[column].push(page.id);
    }
    if (pages.length < PAGE_BATCH) break;
    cursor = pages.at(-1)!.id;
  }

  for (const check of GROUP_CHECKS) {
    const members = await findingRepo.listDuplicates(
      run.id,
      check.column,
      eligible[check.column],
      tx,
    );
    // Members of a group follow each other.
    let first: string[] = [];
    let key: string | null = null;
    for (const [i, member] of members.entries()) {
      if (member.key !== key) {
        key = member.key;
        first = members
          .slice(i, i + DUPLICATE_OTHERS_KEPT + 1)
          .filter((other) => other.key === key)
          .map((other) => other.url);
      }
      const value = check.rule({
        text: member.text,
        words: member.words,
        size: member.size,
        others: first
          .filter((url) => url !== member.url)
          .slice(0, DUPLICATE_OTHERS_KEPT),
      });
      if (value) {
        await add(check.id, check.severity, member, value, member.key);
      }
    }
  }

  const shared = GRAPH_CHECKS["target-shared-keyword"];
  for (const members of meantFor.values()) {
    if (members.length < 2) continue;
    for (const member of members) {
      const target = targets.of(member.url)!;
      await add(
        "target-shared-keyword",
        shared.severity,
        member,
        shared.rule({
          keyword: target.keyword,
          place: target.place,
          others: members
            .filter((other) => other !== member)
            .slice(0, DUPLICATE_OTHERS_KEPT)
            .map((other) => other.url),
        }),
        targetKey(target),
      );
    }
  }

  const broken = GRAPH_CHECKS["broken-internal-link"];
  for (const row of await findingRepo.listBrokenLinks(
    run.id,
    BROKEN_TARGETS_KEPT,
    tx,
  )) {
    await add(
      "broken-internal-link",
      broken.severity,
      { id: row.pageId, url: row.url },
      broken.rule(row),
    );
  }

  const paths = redirectPaths(await findingRepo.listRedirects(run.id, tx));
  for (const [checkId, found] of [
    ["redirect-chain", paths.chains],
    ["redirect-loop", paths.loops],
  ] as const) {
    for (const { row, value } of found) {
      await add(checkId, GRAPH_CHECKS[checkId].severity, row, value);
    }
  }

  const orphan = GRAPH_CHECKS["orphan-page"];
  if (orphan.applies(orphanRun(run))) {
    for (const row of await findingRepo.listOrphans(run.id, tx)) {
      await add("orphan-page", orphan.severity, row, orphan.rule(row));
    }
  }

  for (const check of RUN_CHECKS) {
    const value = check.rule(facts);
    if (value) await add(check.id, check.severity, null, value);
  }
  await flush();

  return [...states.values()].map(({ url, unchecked, raised }) => {
    const listed = [...raised.entries()];
    return {
      runId: run.id,
      projectId: run.projectId,
      url,
      red: listed.filter(([, s]) => s === "critical").map(([id]) => id),
      yellow: listed.filter(([, s]) => s !== "critical").map(([id]) => id),
      unchecked: [...unchecked].filter((id) => !raised.has(id)),
    };
  });
}

const orphanRun = (run: AuditRunRow) => ({
  isComplete: run.isComplete,
  excludePaths: run.options.excludePaths,
});

async function countFindings(runId: number) {
  const counts: AuditFindingCounts = {
    total: 0,
    bySeverity: { critical: 0, warning: 0, info: 0 },
    byCheck: {},
  };
  const change: Record<string, AuditChange> = {};
  /** New findings by severity. */
  const fresh: Record<AuditSeverity, number> = {
    critical: 0,
    warning: 0,
    info: 0,
  };
  const changeOf = (checkId: string) =>
    (change[checkId] ??= { new: 0, open: 0, fixed: 0, notRechecked: 0 });
  for (const row of await findingRepo.countByCheck(runId)) {
    counts.total += row.total;
    counts.bySeverity[row.severity] += row.total;
    counts.byCheck[row.checkId] =
      (counts.byCheck[row.checkId] ?? 0) + row.total;
    if (row.isNew !== null) {
      changeOf(row.checkId)[row.isNew ? "new" : "open"] += row.total;
      if (row.isNew) fresh[row.severity] += row.total;
    }
  }
  return { counts, change, changeOf, fresh };
}

/** The checks whose finding on a page also depends on other pages. */
const DEPENDENT_CHECKS: findingRepo.DependentChecks = {
  link: "broken-internal-link",
  redirects: ["redirect-chain", "redirect-loop"],
  others: [...GROUP_CHECKS.map((check) => check.id), "target-shared-keyword"],
  columns: Object.fromEntries(
    GROUP_CHECKS.map((check) => [check.id, check.column]),
  ),
};

/**
 * Writes the findings of `run`, as it ends, and compares them with the last
 * completed run before it that was evaluated. Only a completed run is
 * compared: any other names the run it is not compared with. Where either run
 * is incomplete, only what both looked at counts as new or fixed.
 */
export async function evaluateRun(run: AuditRunRow): Promise<Evaluation> {
  const previous = await runRepo.findPreviousEvaluated(run.projectId, run.id);
  const targets = await loadTargetFacts(run.projectId);
  const facts = {
    ...(await runFacts(run)),
    keywordsWithoutPage: targets.keywordsWithoutPage,
  };

  // Outside the transaction: analyze keeps its lock until commit, which would
  // make runs of other projects wait for this whole evaluation.
  await findingRepo.analyzeCrawl();

  // A cancelled or failed run saw too little to say what a page's light is.
  const recorded = run.status === "completed" || run.status === "blocked";

  await findingRepo.replaceByRun(run.id, async (tx) => {
    const states = await writeFindings(run, facts, targets, tx);
    if (recorded) await stateRepo.replaceByRun(run.id, states, tx);
    await findingRepo.analyzeFindings(tx);
    // Also on a blocked run: the mail about new critical findings reads it.
    if (previous) {
      await findingRepo.markNew(run.id, previous.id, tx, {
        onlyWhere:
          run.isComplete && previous.isComplete ? undefined : DEPENDENT_CHECKS,
      });
    }
  });

  const { counts, change, changeOf, fresh } = await countFindings(run.id);
  const judged = recorded ? { judgedChecks: PAGE_STATE_CHECKS } : {};
  if (!previous) return { findings: counts, ...judged };
  if (run.status !== "completed") {
    return {
      ...judged,
      findings: counts,
      skippedComparison: {
        previousRun: previous.cuid,
        previousStartedAt: previous.startedAt?.toISOString() ?? null,
      },
    };
  }

  const gone = await findingRepo.countGone({
    runId: run.id,
    previousRunId: previous.id,
    runFindingsComparable: true,
    skippedChecks: GRAPH_CHECKS["orphan-page"].applies(orphanRun(run))
      ? []
      : ["orphan-page"],
    bodyChecks: BODY_CHECKS,
    wholeDocumentChecks: WHOLE_DOCUMENT_CHECKS,
    suspectedCheck: "javascript-rendering-suspected",
    dependent: DEPENDENT_CHECKS,
  });
  const changeBySeverity = { ...fresh };
  for (const row of gone) {
    changeOf(row.checkId)[row.fixed ? "fixed" : "notRechecked"] += row.total;
    if (row.fixed) changeBySeverity[row.severity] -= row.total;
  }

  const totals: AuditChange = { new: 0, open: 0, fixed: 0, notRechecked: 0 };
  for (const entry of Object.values(change)) {
    for (const key of Object.keys(totals) as (keyof AuditChange)[]) {
      totals[key] += entry[key];
    }
  }
  return {
    ...judged,
    findings: counts,
    comparison: {
      previousRun: previous.cuid,
      previousStartedAt: previous.startedAt?.toISOString() ?? null,
      previousPages: previous.pagesCrawled,
      previousBySeverity: previous.summary!.findings!.bySeverity,
      changeBySeverity,
      totals,
      byCheck: change,
    },
  };
}
