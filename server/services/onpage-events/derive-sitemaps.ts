import type { PageIdentityRow } from "#server/repositories/page.repo";
import type { SitemapFetchSinceRow } from "#server/repositories/sitemap-event.repo";
import type { OnpageEvent } from "~~/shared/types/onpage-events";

import { hasNoindex } from "./derive-pages";

/**
 * Sitemap events from the fetch history, per sitemap and oldest first:
 * a run of failed fetches is one row, the first good fetch after it is a
 * recovery, and a good fetch that added or removed URLs is a change.
 */

/** A sitemap's first fetch has no earlier state, so it is never a change. */
export type SitemapIdentity = (sitemapUrl: string) => string;

/** How a change event points at the fetch that produced it. */
export type SitemapChangeSource = {
  eventId: string;
  sitemapId: string;
  fetchMs: number;
  /** The newest good fetch before it, whose rows the change is measured against. */
  previousOkMs: number | null;
  addedCount: number;
  removedCount: number;
};

export function deriveSitemapEvents(
  rows: readonly SitemapFetchSinceRow[],
  cuidOf: SitemapIdentity,
): { events: OnpageEvent[]; changes: SitemapChangeSource[] } {
  const bySitemap = new Map<string, SitemapFetchSinceRow[]>();
  for (const row of rows) {
    const list = bySitemap.get(row.sitemapId) ?? [];
    list.push(row);
    bySitemap.set(row.sitemapId, list);
  }

  const events: OnpageEvent[] = [];
  const changes: SitemapChangeSource[] = [];

  for (const [sitemapId, unsorted] of bySitemap) {
    const list = [...unsorted].sort((a, b) => a.capturedMs - b.capturedMs);
    const identity = {
      sitemapCuid: cuidOf(sitemapId),
      pageCuid: null,
      url: sitemapId,
    };
    const at = (ms: number) => new Date(ms).toISOString();

    let failing: SitemapFetchSinceRow[] = [];
    let previousOkMs: number | null = null;

    const flushFailures = () => {
      if (failing.length === 0) return;
      const first = failing[0]!;
      const last = failing.at(-1)!;
      events.push({
        id: `sitemap-unreachable:${identity.sitemapCuid}:${last.capturedMs}`,
        kind: "sitemap-unreachable",
        category: "sitemaps",
        severity: "err",
        recovery: false,
        at: at(last.capturedMs),
        count: failing.length,
        ...identity,
        data: {
          errorMessage: last.errorMessage,
          failingSince: at(first.capturedMs),
        },
      });
      failing = [];
    };

    for (const row of list) {
      if (row.fetchStatus !== "ok") {
        failing.push(row);
        continue;
      }

      if (failing.length > 0) {
        const since = failing[0]!.capturedMs;
        flushFailures();
        events.push({
          id: `sitemap-recovered:${identity.sitemapCuid}:${row.capturedMs}`,
          kind: "sitemap-recovered",
          category: "sitemaps",
          severity: "info",
          recovery: true,
          at: at(row.capturedMs),
          count: 1,
          ...identity,
          data: { failingSince: at(since), total: row.urlCount },
        });
      }

      const added = row.newUrls ?? 0;
      const removed = row.removedUrls ?? 0;
      if (previousOkMs !== null && (added > 0 || removed > 0)) {
        const id = `sitemap-changed:${identity.sitemapCuid}:${row.capturedMs}`;
        events.push({
          id,
          kind: "sitemap-changed",
          category: "sitemaps",
          severity: "info",
          recovery: false,
          at: at(row.capturedMs),
          count: 1,
          ...identity,
          data: { added, removed, total: row.urlCount },
        });
        changes.push({
          eventId: id,
          sitemapId,
          fetchMs: row.capturedMs,
          previousOkMs,
          addedCount: added,
          removedCount: removed,
        });
      }
      previousOkMs = row.capturedMs;
    }

    flushFailures();
  }

  return { events, changes };
}

/* ── Pages that contradict their sitemap ───────────────────────────────── */

/** The URLs one sitemap change added and removed (a sample, not all). */
export type SitemapUrlChange = {
  source: SitemapChangeSource;
  sitemapCuid: string;
  sitemapUrl: string;
  added: readonly string[];
  removed: readonly string[];
};

/** What a page in a sitemap should not be, from its latest check; or null. */
function conflictOf(page: PageIdentityRow): string | null {
  const status = page.statusCode;
  if (status === null) return null;
  if (status >= 400) return String(status);
  if (status >= 300) return "Weiterleitung";
  if (hasNoindex(page.metaRobots, page.xRobotsTag)) return "noindex";
  return null;
}

/**
 * A URL a crawl added to a sitemap whose page answers with an error, a
 * redirect or noindex, and an indexable page that dropped out of every
 * sitemap. The page is judged by its latest check.
 */
export function deriveSitemapConflicts(
  changes: readonly SitemapUrlChange[],
  pages: ReadonlyMap<string, PageIdentityRow>,
  stillListed: ReadonlySet<string>,
): OnpageEvent[] {
  const events: OnpageEvent[] = [];

  for (const change of changes) {
    const atMs = change.source.fetchMs;
    const identity = {
      sitemapCuid: change.sitemapCuid,
      at: new Date(atMs).toISOString(),
      count: 1,
      recovery: false,
      category: "sitemaps" as const,
    };

    for (const url of change.added) {
      const page = pages.get(url);
      const conflict = page ? conflictOf(page) : null;
      if (!page || !conflict) continue;
      events.push({
        ...identity,
        id: `sitemap-page-conflict:${page.cuid}:${change.sitemapCuid}:${atMs}`,
        kind: "sitemap-page-conflict",
        severity: "warn",
        pageCuid: page.cuid,
        url: page.url,
        data: { conflict },
      });
    }

    for (const url of change.removed) {
      const page = pages.get(url);
      if (
        !page ||
        page.statusCode === null ||
        page.statusCode < 200 ||
        page.statusCode >= 300 ||
        conflictOf(page) !== null ||
        stillListed.has(url)
      ) {
        continue;
      }
      events.push({
        ...identity,
        id: `sitemap-page-removed:${page.cuid}:${change.sitemapCuid}:${atMs}`,
        kind: "sitemap-page-removed",
        severity: "info",
        pageCuid: page.cuid,
        url: page.url,
        data: {},
      });
    }
  }

  return events;
}
