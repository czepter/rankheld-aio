import type {
  NewFindingsRow,
  NewStructuredDataRow,
} from "#server/repositories/audit-finding.repo";
import type {
  FailedRunRow,
  VitalsTransitionRow,
} from "#server/repositories/cwv-run.repo";
import type {
  CheckCountRow,
  ContentRecoveryRow,
  PageIdentityRow,
  ResponseTimeShiftRow,
  SignalTransitionRow,
  StatusTransitionRow,
} from "#server/repositories/page.repo";
import type { GscSitemapEventRow } from "#server/repositories/gsc-sitemap-event.repo";
import type { InspectionReadingRow } from "#server/repositories/page-inspection-event.repo";
import type { RenderingEventRow } from "#server/repositories/project-rendering-event.repo";
import type { SitemapFetchSinceRow } from "#server/repositories/sitemap-event.repo";
import type {
  OnpageEvent,
  OnpageEventCounts,
} from "~~/shared/types/onpage-events";

import { deriveAuditEvents, deriveStructuredDataEvents } from "./derive-audit";
import {
  deriveContentEvents,
  deriveContentRecoveries,
  deriveRenderingEvents,
} from "./derive-content";
import { deriveCwvEvents, deriveCwvFailures } from "./derive-cwv";
import {
  deriveDiscoveries,
  deriveRedirectLoops,
  deriveSignalEvents,
  deriveStatusEvents,
} from "./derive-pages";
import {
  deriveSitemapConflicts,
  deriveSitemapEvents,
  type SitemapChangeSource,
  type SitemapUrlChange,
} from "./derive-sitemaps";
import {
  deriveGscSitemapEvents,
  deriveIndexingEvents,
  deriveRichResultEvents,
} from "./derive-google";
import { deriveResponseTimeEvents } from "./derive-timing";

const DAY_MS = 86_400_000;

/**
 * How far before the period the history is read. The first check of the
 * period needs a check before it to differ from, and a series that began
 * just before the period (a page that went down, a sitemap that failed)
 * should still know when it began.
 */
export const LEAD_IN_DAYS = 7;

export type DeriveInput = {
  now: Date;
  days: number;
  pages: readonly PageIdentityRow[];
  statusRows: readonly StatusTransitionRow[];
  signalRows: readonly SignalTransitionRow[];
  vitalRows: readonly VitalsTransitionRow[];
  fetchRows: readonly SitemapFetchSinceRow[];
  /** Optional readings; an omitted one yields no events of its kind. */
  responseRows?: readonly ResponseTimeShiftRow[];
  checkCounts?: readonly CheckCountRow[];
  recoveryRows?: readonly ContentRecoveryRow[];
  renderingRows?: readonly RenderingEventRow[];
  failedRuns?: readonly FailedRunRow[];
  auditRows?: readonly NewFindingsRow[];
  /** Search Console: URL inspections and the sitemaps it lists. */
  inspectionRows?: readonly InspectionReadingRow[];
  gscSitemapRows?: readonly GscSitemapEventRow[];
  structuredDataRows?: readonly NewStructuredDataRow[];
  /** URLs of recent sitemap changes, to set against the pages' latest check. */
  sitemapUrlChanges?: readonly SitemapUrlChange[];
  /** Of the removed URLs, those some sitemap still lists. */
  stillListed?: ReadonlySet<string>;
  sitemapCuid: (sitemapUrl: string) => string;
  /** Only events of these pages (sitemap events are left out), or no filter. */
  pageCuids?: ReadonlySet<string> | null;
};

export type DerivedEvents = {
  /** The period, newest first. */
  current: OnpageEvent[];
  /** The equal-length period before it, newest first. */
  previous: OnpageEvent[];
  changes: SitemapChangeSource[];
  earliestDataDate: string | null;
};

/** The start of the history a period needs, including the previous period. */
export function historyStart(now: Date, days: number): Date {
  return new Date(now.getTime() - (2 * days + LEAD_IN_DAYS) * DAY_MS);
}

export const newestFirst = (a: OnpageEvent, b: OnpageEvent) =>
  Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id);

export function countEvents(events: readonly OnpageEvent[]): OnpageEventCounts {
  const pages = new Set<string>();
  const sitemaps = new Set<string>();
  const counts: OnpageEventCounts = {
    total: events.length,
    err: 0,
    warn: 0,
    info: 0,
    recoveries: 0,
    pages: 0,
    sitemaps: 0,
  };

  for (const event of events) {
    counts[event.severity] += 1;
    if (event.recovery) counts.recoveries += 1;
    if (event.pageCuid) pages.add(event.pageCuid);
    if (event.sitemapCuid) sitemaps.add(event.sitemapCuid);
  }
  counts.pages = pages.size;
  counts.sitemaps = sitemaps.size;
  return counts;
}

export function deriveEvents(input: DeriveInput): DerivedEvents {
  const { now, days } = input;
  const start = now.getTime() - days * DAY_MS;
  const previousStart = start - days * DAY_MS;
  const pageById = new Map(input.pages.map((page) => [page.id, page]));

  const sitemap = deriveSitemapEvents(input.fetchRows, input.sitemapCuid);
  const filter = input.pageCuids ?? null;

  const all = [
    ...deriveStatusEvents(input.statusRows, pageById),
    ...deriveRedirectLoops(input.statusRows, pageById),
    ...deriveSignalEvents(input.signalRows, pageById),
    ...deriveContentEvents(input.signalRows, pageById, input.checkCounts ?? []),
    ...deriveContentRecoveries(input.recoveryRows ?? [], pageById),
    ...deriveRenderingEvents(input.renderingRows ?? []),
    ...deriveResponseTimeEvents(input.responseRows ?? [], pageById),
    ...deriveCwvEvents(input.vitalRows, pageById),
    ...deriveCwvFailures(input.failedRuns ?? [], pageById),
    ...deriveSitemapConflicts(
      input.sitemapUrlChanges ?? [],
      new Map(input.pages.map((page) => [page.url, page])),
      input.stillListed ?? new Set(),
    ),
    ...deriveDiscoveries(
      input.pages,
      new Date(previousStart).toISOString().slice(0, 10),
    ),
    ...deriveIndexingEvents(input.inspectionRows ?? [], pageById),
    ...deriveRichResultEvents(input.inspectionRows ?? [], pageById),
    ...(filter ? [] : sitemap.events),
    ...(filter
      ? []
      : deriveGscSitemapEvents(input.gscSitemapRows ?? [], input.sitemapCuid)),
    ...(filter ? [] : deriveAuditEvents(input.auditRows ?? [])),
    ...(filter
      ? []
      : deriveStructuredDataEvents(input.structuredDataRows ?? [])),
  ].filter(
    (event) => !filter || (event.pageCuid && filter.has(event.pageCuid)),
  );

  const within = (from: number, to: number) =>
    all
      .filter((event) => {
        const at = Date.parse(event.at);
        return at >= from && at < to;
      })
      .sort(newestFirst);

  const current = within(start, now.getTime() + 1);
  const shown = new Set(current.map((event) => event.id));

  const earliest = input.pages
    .map((page) => page.firstSeenDate)
    .filter((day): day is string => day !== null)
    .sort()[0];

  return {
    current,
    previous: within(previousStart, start),
    changes: sitemap.changes.filter((change) => shown.has(change.eventId)),
    earliestDataDate: earliest ?? null,
  };
}
