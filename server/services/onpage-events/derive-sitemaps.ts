import type { SitemapFetchSinceRow } from "#server/repositories/sitemap-event.repo";
import type { OnpageEvent } from "~~/shared/types/onpage-events";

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
        });
      }
      previousOkMs = row.capturedMs;
    }

    flushFailures();
  }

  return { events, changes };
}
