import type { PageInspectionRecordRow } from "#server/repositories/page-inspection-event.repo";
import type {
  InspectionDiffField,
  InspectionSource,
  UrlInspectionRecord,
} from "~~/shared/types/inspection";

import { INSPECTION_DIFF_FIELDS } from "./inspection-diff";

const SOURCES: ReadonlySet<string> = new Set(["user", "mcp", "schedule"]);

function richResultsOf(
  row: PageInspectionRecordRow,
): UrlInspectionRecord["richResults"] {
  // Neither a verdict nor an issue list: the answer had no such section.
  if (row.richResultsVerdict === null && row.richResultIssues === null) {
    return null;
  }
  const issues = row.richResultIssues ?? [];
  const byType = new Map<string, { errors: number; warnings: number }>();
  for (const issue of issues) {
    const entry = byType.get(issue.type) ?? { errors: 0, warnings: 0 };
    if (issue.severity === "ERROR") entry.errors += 1;
    else entry.warnings += 1;
    byType.set(issue.type, entry);
  }
  return {
    verdict: row.richResultsVerdict,
    issues,
    byType: [...byType]
      .map(([type, counts]) => ({ type, ...counts }))
      .sort((a, b) => a.type.localeCompare(b.type)),
  };
}

/** A stored inspection as the API and the MCP tools show it. */
export function toUrlInspectionRecord(
  row: PageInspectionRecordRow,
  page: { cuid: string; url: string } | null,
  fallbackUrl = "",
): UrlInspectionRecord {
  const known: ReadonlySet<string> = new Set(INSPECTION_DIFF_FIELDS);
  return {
    pageId: page?.cuid ?? null,
    url: page?.url ?? fallbackUrl,
    inspectedAt: row.capturedAt.toISOString(),
    source: (SOURCES.has(row.source)
      ? row.source
      : "schedule") as InspectionSource,
    verdict: row.verdict,
    coverageState: row.coverageState,
    indexingState: row.indexingState,
    robotsTxtState: row.robotsTxtState,
    pageFetchState: row.pageFetchState,
    crawledAs: row.crawledAs,
    lastCrawlAt: row.lastCrawlTime?.toISOString() ?? null,
    userCanonical: row.userCanonical,
    googleCanonical: row.googleCanonical,
    referringSitemaps: row.referringSitemaps ?? [],
    referringUrls: row.referringUrls ?? [],
    richResults: richResultsOf(row),
    mobileUsability: row.mobileUsability ?? null,
    inspectionLink: row.inspectionLink,
    changedFields: row.changedFields.filter(
      (field): field is InspectionDiffField => known.has(field),
    ),
  };
}
