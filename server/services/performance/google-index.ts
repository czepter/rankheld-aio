import * as pageInspectionRepo from "#server/repositories/page-inspection-event.repo";
import { toUrlInspectionRecord } from "#server/services/gsc/url-inspection-record";
import type { PageGoogleIndex } from "~~/shared/types/inspection";

const DAY_MS = 86_400_000;
/** An inspection older than this is no longer what Google says now. */
const LOOKBACK_DAYS = 120;

const stripSlash = (url: string) => url.replace(/\/+$/, "");

/** The newest successful URL inspection of a page, or null if there is none. */
export async function getPageGoogleIndex(
  page: { id: number; cuid: string; url: string },
  now: Date = new Date(),
): Promise<PageGoogleIndex | null> {
  const row = await pageInspectionRepo.findLatestSuccessfulForPage(
    page.id,
    new Date(now.getTime() - LOOKBACK_DAYS * DAY_MS),
  );
  if (!row) return null;

  // The inspection before the newest, for "was X, is Y" on the page.
  const [, before] = await pageInspectionRepo.listHistoryForPage(
    page.id,
    2,
    now,
  );

  const byType = new Map<string, { errors: number; warnings: number }>();
  for (const issue of row.richResultIssues ?? []) {
    const entry = byType.get(issue.type) ?? { errors: 0, warnings: 0 };
    if (issue.severity === "ERROR") entry.errors += 1;
    else entry.warnings += 1;
    byType.set(issue.type, entry);
  }

  const ownCanonicalDiffers =
    row.googleCanonical !== null &&
    stripSlash(row.googleCanonical) !== stripSlash(page.url);

  return {
    checkedAt: row.capturedAt.toISOString(),
    verdict: row.verdict,
    indexed:
      row.verdict === null || row.verdict === "VERDICT_UNSPECIFIED"
        ? null
        : row.verdict === "PASS",
    coverageState: row.coverageState,
    lastCrawlTime: row.lastCrawlTime?.toISOString() ?? null,
    googleCanonical: ownCanonicalDiffers ? row.googleCanonical : null,
    richResultIssues: [...byType]
      .map(([type, counts]) => ({ type, ...counts }))
      .sort((a, b) => a.type.localeCompare(b.type)),
    latest: toUrlInspectionRecord(row, page),
    previous: before ? toUrlInspectionRecord(before, page) : null,
    inspectedAt: row.capturedAt.toISOString(),
  };
}
