import {
  EMPTY_LISTING_PATH,
  type GscSitemapEventRow,
} from "#server/repositories/gsc-sitemap-event.repo";
import { projectSitemapCuid } from "~~/shared/utils/project-sitemap-paths";
import type { SitemapSearchConsole } from "~~/shared/types/sitemap";

import type { SitemapRow } from "./report";

const day = (value: Date | null) => value?.toISOString().split("T")[0];

/** Trailing slashes and the fragment do not make a different sitemap. */
export const sitemapUrlKey = (url: string) =>
  url.replace(/#.*$/, "").replace(/\/+$/, "");

function toSearchConsole(row: GscSitemapEventRow): SitemapSearchConsole {
  return {
    listed: true,
    sentAt: day(row.lastSubmitted),
    lastRead: day(row.lastDownloaded),
    errors: row.errors,
    warnings: row.warnings,
    checkedAt: row.capturedAt.toISOString(),
  };
}

/**
 * Sets Search Console's latest listing against the sitemaps the crawler
 * found, matched by URL. A sitemap Google lists that the crawler did not find
 * is added as a row of its own. Without any listing the rows stay as they are:
 * not knowing is different from "not sent".
 */
export function applySearchConsole(
  rows: SitemapRow[],
  latest: readonly GscSitemapEventRow[],
  projectCuid: string,
): SitemapRow[] {
  if (latest.length === 0) return rows;

  /* A run that listed nothing leaves only its marker row. */
  const listing = latest.filter((row) => row.path !== EMPTY_LISTING_PATH);
  const byUrl = new Map(listing.map((row) => [sitemapUrlKey(row.path), row]));
  const checkedAt = latest
    .map((row) => row.capturedAt)
    .sort((a, b) => b.getTime() - a.getTime())[0]!
    .toISOString();
  const known = new Set(rows.map((row) => sitemapUrlKey(row.url)));

  const enriched = rows.map((row): SitemapRow => {
    const match = byUrl.get(sitemapUrlKey(row.url));
    return {
      ...row,
      searchConsole: match
        ? toSearchConsole(match)
        : { listed: false, errors: 0, warnings: 0, checkedAt },
    };
  });

  const unknown = listing
    .filter((row) => !known.has(sitemapUrlKey(row.path)))
    .map((row): SitemapRow => {
      const searchConsole = toSearchConsole(row);
      return {
        url: row.path,
        cuid: projectSitemapCuid(projectCuid, row.path),
        isIndex: row.isSitemapsIndex ?? false,
        submitted: searchConsole.sentAt ?? day(row.capturedAt)!,
        lastRead: searchConsole.lastRead,
        discovered: row.submittedUrls ?? 0,
        indexed: 0,
        status: row.errors > 0 ? "error" : row.warnings > 0 ? "warn" : "ok",
        sources: [{ kind: "search-console" }],
        state: "active",
        searchConsole,
      };
    })
    .sort((a, b) => a.url.localeCompare(b.url));

  return [...enriched, ...unknown];
}
