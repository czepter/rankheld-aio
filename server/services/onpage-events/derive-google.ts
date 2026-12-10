import type { GscSitemapEventRow } from "#server/repositories/gsc-sitemap-event.repo";
import type { InspectionReadingRow } from "#server/repositories/page-inspection-event.repo";
import type {
  OnpageEvent,
  OnpageRichResultIssue,
} from "~~/shared/types/onpage-events";

import { base, type PageLookup } from "./derive-pages";
import type { SitemapIdentity } from "./derive-sitemaps";

/**
 * Events from what Search Console itself reports: Google's index status of a
 * page, its structured data problems, and the sitemaps it lists. Like every
 * event here each one is a reading that differs from the reading before it;
 * a first reading has nothing to differ from, and a failed call is skipped,
 * not read as a change.
 */

/** New problems listed on a row. The count says how many there are. */
const NEW_ISSUES_SHOWN = 5;

function byPage(rows: readonly InspectionReadingRow[]) {
  const pages = new Map<number, InspectionReadingRow[]>();
  for (const row of rows) {
    const list = pages.get(row.pageId) ?? [];
    list.push(row);
    pages.set(row.pageId, list);
  }
  for (const list of pages.values()) {
    list.sort((a, b) => a.capturedMs - b.capturedMs);
  }
  return pages;
}

/** Consecutive pairs of a list. */
function* pairs<T>(list: readonly T[]): Generator<[T, T]> {
  for (let index = 1; index < list.length; index += 1) {
    yield [list[index - 1]!, list[index]!];
  }
}

/* ── Index status ──────────────────────────────────────────────────────── */

const KNOWN_VERDICTS: ReadonlySet<string> = new Set([
  "PASS",
  "FAIL",
  "NEUTRAL",
]);

export function deriveIndexingEvents(
  rows: readonly InspectionReadingRow[],
  pages: PageLookup,
): OnpageEvent[] {
  const events: OnpageEvent[] = [];

  for (const [pageId, list] of byPage(rows)) {
    const page = pages.get(pageId);
    if (!page) continue;

    /* PARTIAL and an unspecified verdict say nothing about the index. */
    const readings = list.filter(
      (row) =>
        row.errorMessage === null &&
        row.verdict !== null &&
        KNOWN_VERDICTS.has(row.verdict),
    );

    for (const [prev, row] of pairs(readings)) {
      const wasIndexed = prev.verdict === "PASS";
      const isIndexed = row.verdict === "PASS";
      const coverage = {
        coverageFrom: prev.coverageState,
        coverageTo: row.coverageState,
      };

      if (wasIndexed && !isIndexed) {
        events.push(
          base(
            page,
            "google-index-lost",
            "indexing",
            "warn",
            row.capturedMs,
            coverage,
          ),
        );
      } else if (!wasIndexed && isIndexed) {
        events.push(
          base(
            page,
            "google-index-gained",
            "indexing",
            "info",
            row.capturedMs,
            coverage,
            true,
          ),
        );
      } else if (
        !wasIndexed &&
        !isIndexed &&
        prev.coverageState !== null &&
        row.coverageState !== null &&
        prev.coverageState !== row.coverageState
      ) {
        events.push(
          base(
            page,
            "google-index-reason-changed",
            "indexing",
            "info",
            row.capturedMs,
            coverage,
          ),
        );
      }

      if (
        prev.googleCanonical !== null &&
        row.googleCanonical !== null &&
        prev.googleCanonical !== row.googleCanonical
      ) {
        events.push(
          base(
            page,
            "google-canonical-changed",
            "indexing",
            "warn",
            row.capturedMs,
            {
              googleCanonicalFrom: prev.googleCanonical,
              googleCanonicalTo: row.googleCanonical,
            },
          ),
        );
      }
    }
  }

  return events;
}

/* ── Structured data ───────────────────────────────────────────────────── */

const issueKey = (issue: OnpageRichResultIssue) =>
  `${issue.type}\u0000${issue.severity}\u0000${issue.message}`;

export function deriveRichResultEvents(
  rows: readonly InspectionReadingRow[],
  pages: PageLookup,
): OnpageEvent[] {
  const events: OnpageEvent[] = [];

  for (const [pageId, list] of byPage(rows)) {
    const page = pages.get(pageId);
    if (!page) continue;

    /* A reading without a rich-results section says nothing either way. */
    const readings = list.filter(
      (row) => row.errorMessage === null && row.richResultIssues !== null,
    );

    for (const [prev, row] of pairs(readings)) {
      const before = prev.richResultIssues ?? [];
      const now = row.richResultIssues ?? [];
      const known = new Set(before.map(issueKey));
      const added = now.filter((issue) => !known.has(issueKey(issue)));

      if (added.length > 0) {
        const worst = [...added].sort(
          (a, b) =>
            Number(b.severity === "ERROR") - Number(a.severity === "ERROR"),
        );
        events.push(
          base(
            page,
            "rich-result-issues-new",
            "structured-data",
            added.some((issue) => issue.severity === "ERROR") ? "err" : "warn",
            row.capturedMs,
            {
              issueCount: added.length,
              newIssues: worst.slice(0, NEW_ISSUES_SHOWN),
            },
          ),
        );
      } else if (before.length > 0 && now.length === 0) {
        events.push(
          base(
            page,
            "rich-result-issues-resolved",
            "structured-data",
            "info",
            row.capturedMs,
            { issueCount: before.length },
            true,
          ),
        );
      }
    }
  }

  return events;
}

/* ── Sitemaps listed in Search Console ─────────────────────────────────── */

export function deriveGscSitemapEvents(
  rows: readonly GscSitemapEventRow[],
  cuidOf: SitemapIdentity,
): OnpageEvent[] {
  const byPath = new Map<string, GscSitemapEventRow[]>();
  for (const row of rows) {
    const list = byPath.get(row.path) ?? [];
    list.push(row);
    byPath.set(row.path, list);
  }

  const events: OnpageEvent[] = [];
  for (const [path, unsorted] of byPath) {
    const list = [...unsorted].sort(
      (a, b) => a.capturedAt.getTime() - b.capturedAt.getTime(),
    );
    const sitemapCuid = cuidOf(path);

    const event = (
      kind: OnpageEvent["kind"],
      severity: OnpageEvent["severity"],
      atMs: number,
      from: number,
      to: number,
      recovery = false,
    ): OnpageEvent => ({
      id: `${kind}:${sitemapCuid}:${atMs}`,
      kind,
      category: "sitemaps",
      severity,
      recovery,
      at: new Date(atMs).toISOString(),
      count: 1,
      pageCuid: null,
      sitemapCuid,
      url: path,
      data: { countFrom: from, countTo: to },
    });

    for (const [prev, row] of pairs(list)) {
      const atMs = row.capturedAt.getTime();
      if (row.errors > prev.errors) {
        events.push(
          event("gsc-sitemap-errors", "err", atMs, prev.errors, row.errors),
        );
      } else if (prev.errors > 0 && row.errors === 0) {
        events.push(
          event(
            "gsc-sitemap-errors-resolved",
            "info",
            atMs,
            prev.errors,
            row.errors,
            true,
          ),
        );
      }
      if (row.warnings > prev.warnings) {
        events.push(
          event(
            "gsc-sitemap-warnings",
            "warn",
            atMs,
            prev.warnings,
            row.warnings,
          ),
        );
      }
    }
  }

  return events;
}
