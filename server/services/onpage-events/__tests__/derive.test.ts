import { describe, expect, it } from "vitest";

import type { VitalsTransitionRow } from "#server/repositories/cwv-run.repo";
import type {
  ContentReading,
  PageIdentityRow,
  SignalTransitionRow,
  StatusTransitionRow,
} from "#server/repositories/page.repo";
import type { SitemapFetchSinceRow } from "#server/repositories/sitemap-event.repo";

import { cwvBucket } from "../derive-cwv";
import { deriveDiscoveries, deriveSignalEvents } from "../derive-pages";
import { countEvents, deriveEvents, historyStart } from "../derive";

const NOW = new Date("2026-11-29T06:00:00.000Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (hoursAgo: number) => NOW.getTime() - hoursAgo * HOUR;

const page = (id: number, extra: Partial<PageIdentityRow> = {}) => ({
  id,
  cuid: `page-${id}`,
  url: `https://example.com/p${id}`,
  title: null,
  firstSeenDate: "2026-01-01",
  createdAt: new Date("2026-01-01T08:00:00Z"),
  statusCode: 200,
  redirectCount: null,
  metaRobots: null,
  xRobotsTag: null,
  ...extra,
});

const PAGES = [page(1), page(2)];

const status = (
  capturedMs: number,
  from: number | null,
  to: number | null,
  extra: Partial<StatusTransitionRow> = {},
): StatusTransitionRow => ({
  pageId: 1,
  capturedMs,
  prevCapturedMs: capturedMs - DAY,
  statusCode: to,
  errorMessage: to === null ? "timeout" : null,
  prevStatusCode: from,
  prevErrorMessage: from === null ? "timeout" : null,
  loopCandidate: false,
  prevLoopCandidate: false,
  redirectChain: null,
  ...extra,
});

const noReading = (): ContentReading => ({
  title: null,
  metaDescription: null,
  h1Texts: null,
  imagesMissingAlt: null,
  wordCount: null,
  contentHash: null,
  mainWordCount: null,
  contentInternalLinkCount: null,
  frameHash: null,
  frameInternalLinkCount: null,
  extractionVersion: null,
});

const signal = (
  extra: Partial<SignalTransitionRow> = {},
): SignalTransitionRow => ({
  pageId: 1,
  capturedMs: at(2),
  statusCode: 200,
  metaRobots: null,
  xRobotsTag: null,
  canonicalUrl: null,
  robotsBlocked: null,
  finalUrl: null,
  redirectCount: null,
  prevStatusCode: 200,
  prevMetaRobots: null,
  prevXRobotsTag: null,
  prevCanonicalUrl: null,
  prevRobotsBlocked: null,
  prevFinalUrl: null,
  prevRedirectCount: null,
  title: null,
  prevTitle: null,
  content: noReading(),
  prevContent: noReading(),
  ...extra,
});

const vitals = (
  extra: Partial<VitalsTransitionRow> = {},
): VitalsTransitionRow => ({
  pageId: 1,
  capturedMs: at(3),
  device: "mobile",
  lcp: null,
  inp: null,
  cls: null,
  prevLcp: null,
  prevInp: null,
  prevCls: null,
  performanceScore: null,
  seoScore: null,
  prevPerformanceScore: null,
  prevSeoScore: null,
  ...extra,
});

const fetchRow = (
  hoursAgo: number,
  extra: Partial<SitemapFetchSinceRow> = {},
): SitemapFetchSinceRow => ({
  sitemapId: "https://example.com/sitemap.xml",
  capturedMs: at(hoursAgo),
  fetchStatus: "ok",
  urlCount: 100,
  newUrls: 0,
  removedUrls: 0,
  errorMessage: null,
  ...extra,
});

function derive(
  input: Partial<Parameters<typeof deriveEvents>[0]> = {},
  days = 7,
) {
  return deriveEvents({
    now: NOW,
    days,
    pages: PAGES,
    statusRows: [],
    signalRows: [],
    vitalRows: [],
    fetchRows: [],
    sitemapCuid: (url) => `cuid:${url}`,
    ...input,
  });
}

describe("status events", () => {
  it("reports a page that stops answering with 200 as warn for 404", () => {
    const { current } = derive({ statusRows: [status(at(5), 200, 404)] });

    expect(current).toHaveLength(1);
    expect(current[0]).toMatchObject({
      kind: "status-changed",
      category: "reachability",
      severity: "warn",
      recovery: false,
      pageCuid: "page-1",
      data: { statusFrom: "200", statusTo: "404" },
    });
  });

  it("calls a 5xx and a failed fetch errors", () => {
    const { current } = derive({
      statusRows: [
        status(at(5), 200, 503),
        status(at(4), 200, null, { pageId: 2 }),
      ],
    });

    expect(current.map((event) => event.severity)).toEqual(["err", "err"]);
    expect(current.find((event) => event.pageCuid === "page-2")?.data).toEqual({
      statusFrom: "200",
      statusTo: "Fehler",
    });
  });

  it("treats a redirect set up on a working page as information", () => {
    const { current } = derive({ statusRows: [status(at(5), 200, 301)] });
    expect(current[0]).toMatchObject({
      kind: "status-changed",
      severity: "info",
    });
  });

  it("reports the way back as a recovery and says how long it was down", () => {
    const { current } = derive({
      statusRows: [status(at(60), 200, 503), status(at(12), 503, 200)],
    });

    const recovered = current.find((event) => event.kind === "recovered");
    expect(recovered).toMatchObject({
      severity: "info",
      recovery: true,
      data: {
        statusFrom: "503",
        statusTo: "200",
        downSince: new Date(at(60)).toISOString(),
      },
    });
  });

  it("leaves the downtime out when the outage began before the history", () => {
    const { current } = derive({ statusRows: [status(at(12), 503, 200)] });
    expect(current[0]!.data.downSince).toBeUndefined();
  });

  it("emits nothing for an unchanged or unknown status", () => {
    const { current } = derive({
      statusRows: [
        status(at(5), 200, 200),
        status(at(4), null, 200, { prevErrorMessage: null }),
      ],
    });
    expect(current).toEqual([]);
  });

  it("drops events older than the period but keeps them as the previous period", () => {
    const { current, previous } = derive({
      statusRows: [status(at(8 * 24), 200, 404), status(at(2 * 24), 200, 404)],
    });

    expect(current).toHaveLength(1);
    expect(previous).toHaveLength(1);
    expect(countEvents(previous).warn).toBe(1);
  });

  it("ignores pages it does not know", () => {
    const { current } = derive({
      statusRows: [status(at(5), 200, 404, { pageId: 99 })],
    });
    expect(current).toEqual([]);
  });

  it("collapses changes within 24 hours into one flapping row", () => {
    const rows = [
      status(at(20), 200, 500),
      status(at(16), 500, 200),
      status(at(12), 200, 500),
      status(at(8), 500, 200),
      status(at(4), 200, 500),
    ];
    const { current } = derive({ statusRows: rows });

    expect(current).toHaveLength(1);
    expect(current[0]).toMatchObject({
      kind: "status-flapping",
      severity: "warn",
      count: 5,
      at: new Date(at(4)).toISOString(),
      data: { statusFrom: "200", statusTo: "500", statusLast: "500" },
    });
  });

  it("keeps two changes apart and starts a new series after a quiet day", () => {
    const two = derive({
      statusRows: [status(at(10), 200, 500), status(at(8), 500, 200)],
    });
    expect(two.current.map((event) => event.kind).sort()).toEqual([
      "recovered",
      "status-changed",
    ]);

    const spread = derive({
      statusRows: [
        status(at(100), 200, 500),
        status(at(60), 500, 200),
        status(at(20), 200, 500),
      ],
    });
    expect(spread.current.map((event) => event.kind)).not.toContain(
      "status-flapping",
    );
  });
});

describe("indexing and redirect events", () => {
  const pages = new Map(PAGES.map((p) => [p.id, p]));

  it("sets noindex from meta robots or the X-Robots-Tag", () => {
    const events = deriveSignalEvents(
      [
        signal({
          metaRobots: "noindex, follow",
          prevMetaRobots: "index, follow",
        }),
        signal({ pageId: 2, xRobotsTag: "noindex", capturedMs: at(1) }),
      ],
      pages,
    );

    expect(events.map((event) => event.kind)).toEqual([
      "noindex-set",
      "noindex-set",
    ]);
    expect(events[0]).toMatchObject({
      severity: "err",
      data: { robotsFrom: "index, follow", robotsTo: "noindex, follow" },
    });
    expect(events[1]!.data.robotsTo).toBe("X-Robots-Tag: noindex");
  });

  it("removes noindex as a recovery", () => {
    const [event] = deriveSignalEvents(
      [signal({ prevMetaRobots: "noindex", metaRobots: "index" })],
      pages,
    );
    expect(event).toMatchObject({
      kind: "noindex-removed",
      severity: "info",
      recovery: true,
    });
  });

  it("does not read vanished signals on an error page as a change", () => {
    const events = deriveSignalEvents(
      [
        signal({
          statusCode: 404,
          prevMetaRobots: "noindex",
          prevCanonicalUrl: "https://example.com/a",
        }),
      ],
      pages,
    );
    expect(events).toEqual([]);
  });

  it("reports a changed canonical only when both sides are known", () => {
    const events = deriveSignalEvents(
      [
        signal({
          prevCanonicalUrl: "https://example.com/de/preise",
          canonicalUrl: "https://example.com/preise",
        }),
        signal({
          pageId: 2,
          prevCanonicalUrl: null,
          canonicalUrl: "https://example.com/x",
        }),
      ],
      pages,
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "canonical-changed",
      severity: "warn",
      data: { canonicalFrom: "https://example.com/de/preise" },
    });
  });

  it("reports robots.txt flips in both directions, not unknown", () => {
    const events = deriveSignalEvents(
      [
        signal({ prevRobotsBlocked: false, robotsBlocked: true }),
        signal({ pageId: 2, prevRobotsBlocked: true, robotsBlocked: false }),
        signal({
          pageId: 2,
          capturedMs: at(1),
          prevRobotsBlocked: null,
          robotsBlocked: true,
        }),
      ],
      pages,
    );
    expect(
      events.map((event) => [event.kind, event.severity, event.recovery]),
    ).toEqual([
      ["robots-blocked", "warn", false],
      ["robots-allowed", "info", true],
    ]);
  });

  it("reports a new redirect target only while the page still redirects", () => {
    const events = deriveSignalEvents(
      [
        signal({
          statusCode: 301,
          prevStatusCode: 301,
          redirectCount: 1,
          prevRedirectCount: 1,
          prevFinalUrl: "https://example.com/preise",
          finalUrl: "https://example.com/pricing",
        }),
        signal({
          pageId: 2,
          redirectCount: 0,
          prevRedirectCount: 1,
          prevFinalUrl: "https://example.com/a",
          finalUrl: "https://example.com/b",
        }),
      ],
      pages,
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "redirect-target-changed",
      category: "redirects",
      severity: "warn",
      data: {
        targetFrom: "https://example.com/preise",
        targetTo: "https://example.com/pricing",
      },
    });
  });
});

describe("title events", () => {
  const pages = new Map(PAGES.map((p) => [p.id, p]));

  it("reports a changed title as information, trimmed", () => {
    const [event] = deriveSignalEvents(
      [
        signal({
          prevTitle: " SERP Tracking erklärt ",
          title: "SERP Tracking erklärt: Positionen",
        }),
      ],
      pages,
    );
    expect(event).toMatchObject({
      kind: "title-changed",
      category: "content",
      severity: "info",
      data: {
        titleFrom: "SERP Tracking erklärt",
        titleTo: "SERP Tracking erklärt: Positionen",
      },
    });
  });

  it("reports a title that became empty as a warning", () => {
    const [event] = deriveSignalEvents(
      [signal({ prevTitle: "Start", title: "  " })],
      pages,
    );
    expect(event).toMatchObject({ kind: "title-removed", severity: "warn" });
  });

  it("stays silent for unknown titles and for whitespace-only differences", () => {
    expect(
      deriveSignalEvents(
        [
          signal({ prevTitle: null, title: "Neu" }),
          signal({ prevTitle: "Alt", title: null }),
          signal({ prevTitle: "Alt", title: " Alt " }),
        ],
        pages,
      ),
    ).toEqual([]);
  });
});

describe("core web vitals", () => {
  it("uses Google's thresholds", () => {
    expect(cwvBucket("LCP", 2.5)).toBe("good");
    expect(cwvBucket("LCP", 2.51)).toBe("needs-improvement");
    expect(cwvBucket("LCP", 4)).toBe("needs-improvement");
    expect(cwvBucket("LCP", 4.01)).toBe("poor");
    expect(cwvBucket("INP", 200)).toBe("good");
    expect(cwvBucket("INP", 501)).toBe("poor");
    expect(cwvBucket("CLS", 0.1)).toBe("good");
    expect(cwvBucket("CLS", 0.25)).toBe("needs-improvement");
    expect(cwvBucket("CLS", 0.26)).toBe("poor");
  });

  it("reports a metric that crosses into a worse bucket", () => {
    const { current } = derive({
      vitalRows: [vitals({ prevLcp: 2.1, lcp: 4.3 })],
    });
    expect(current).toHaveLength(1);
    expect(current[0]).toMatchObject({
      kind: "cwv-worse",
      severity: "err",
      recovery: false,
      data: {
        metric: "LCP",
        valueFrom: 2.1,
        valueTo: 4.3,
        bucketFrom: "good",
        bucketTo: "poor",
        device: "mobile",
      },
    });
  });

  it("warns, not errs, for a drop to needs-improvement", () => {
    const { current } = derive({
      vitalRows: [vitals({ prevInp: 150, inp: 300 })],
    });
    expect(current[0]).toMatchObject({ kind: "cwv-worse", severity: "warn" });
  });

  it("reports an improvement as a recovery", () => {
    const { current } = derive({
      vitalRows: [vitals({ prevInp: 310, inp: 180, device: "desktop" })],
    });
    expect(current[0]).toMatchObject({
      kind: "cwv-better",
      severity: "info",
      recovery: true,
      data: { metric: "INP", device: "desktop" },
    });
  });

  it("stays silent while the rating holds, and for missing readings", () => {
    const { current } = derive({
      vitalRows: [
        vitals({ prevLcp: 1.2, lcp: 2.4, prevCls: 0.3, cls: 0.5 }),
        vitals({ prevInp: null, inp: 900 }),
      ],
    });
    expect(current).toEqual([]);
  });

  it("emits one row per metric that changed", () => {
    const { current } = derive({
      vitalRows: [vitals({ prevLcp: 1, lcp: 5, prevCls: 0.05, cls: 0.2 })],
    });
    expect(current.map((event) => event.data.metric).sort()).toEqual([
      "CLS",
      "LCP",
    ]);
  });
});

describe("sitemap events", () => {
  it("collapses consecutive failures and says since when", () => {
    const { current } = derive({
      fetchRows: [
        fetchRow(100),
        fetchRow(48, {
          fetchStatus: "error",
          urlCount: null,
          errorMessage: "HTTP 503",
        }),
        fetchRow(24, {
          fetchStatus: "error",
          urlCount: null,
          errorMessage: "HTTP 503",
        }),
        fetchRow(1, {
          fetchStatus: "error",
          urlCount: null,
          errorMessage: "HTTP 503",
        }),
      ],
    });

    expect(current).toHaveLength(1);
    expect(current[0]).toMatchObject({
      kind: "sitemap-unreachable",
      severity: "err",
      count: 3,
      sitemapCuid: "cuid:https://example.com/sitemap.xml",
      pageCuid: null,
      data: {
        errorMessage: "HTTP 503",
        failingSince: new Date(at(48)).toISOString(),
      },
    });
  });

  it("reports the first good fetch after a failure as a recovery", () => {
    const { current } = derive({
      fetchRows: [
        fetchRow(30),
        fetchRow(20, { fetchStatus: "error", urlCount: null }),
        fetchRow(5),
      ],
    });
    expect(current.map((event) => event.kind).sort()).toEqual([
      "sitemap-recovered",
      "sitemap-unreachable",
    ]);
    expect(
      current.find((event) => event.kind === "sitemap-recovered"),
    ).toMatchObject({
      recovery: true,
      severity: "info",
    });
  });

  it("reports added and removed URLs, with the total and the crawl to read", () => {
    const { current, changes } = derive({
      fetchRows: [
        fetchRow(30, { urlCount: 312 }),
        fetchRow(5, { urlCount: 321, newUrls: 12, removedUrls: 3 }),
      ],
    });

    expect(current).toHaveLength(1);
    expect(current[0]).toMatchObject({
      kind: "sitemap-changed",
      severity: "info",
      data: { added: 12, removed: 3, total: 321 },
    });
    expect(changes).toEqual([
      expect.objectContaining({
        eventId: current[0]!.id,
        fetchMs: at(5),
        previousOkMs: at(30),
        addedCount: 12,
        removedCount: 3,
      }),
    ]);
  });

  it("treats a sitemap's first fetch as the starting stock", () => {
    const { current } = derive({
      fetchRows: [fetchRow(5, { urlCount: 321, newUrls: 321 })],
    });
    expect(current).toEqual([]);
  });

  it("emits nothing for a fetch that changed nothing", () => {
    const { current } = derive({ fetchRows: [fetchRow(30), fetchRow(5)] });
    expect(current).toEqual([]);
  });

  it("is left out when events are filtered to a page group", () => {
    const { current } = derive({
      pageCuids: new Set(["page-1"]),
      statusRows: [
        status(at(5), 200, 404),
        status(at(4), 200, 404, { pageId: 2 }),
      ],
      fetchRows: [fetchRow(30), fetchRow(5, { newUrls: 2 })],
    });
    expect(current.map((event) => event.pageCuid)).toEqual(["page-1"]);
  });
});

describe("discoveries", () => {
  it("does not count the first crawl's stock as news", () => {
    const events = deriveDiscoveries(
      [
        page(1, { firstSeenDate: "2026-11-01" }),
        page(2, { firstSeenDate: "2026-11-01" }),
        page(3, {
          firstSeenDate: "2026-11-28",
          createdAt: new Date("2026-11-28T04:10:00Z"),
        }),
      ],
      "2026-11-20",
    );

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "page-discovered",
      severity: "info",
      pageCuid: "page-3",
      at: "2026-11-28T04:10:00.000Z",
    });
  });

  it("skips pages seen before the period", () => {
    const events = deriveDiscoveries(
      [
        page(1, { firstSeenDate: "2026-01-01" }),
        page(2, { firstSeenDate: "2026-10-01" }),
      ],
      "2026-11-20",
    );
    expect(events).toEqual([]);
  });
});

describe("period and counts", () => {
  it("reads the history a week before the previous period", () => {
    expect(historyStart(NOW, 7).getTime()).toBe(NOW.getTime() - 21 * DAY);
    expect(historyStart(NOW, 90).getTime()).toBe(NOW.getTime() - 187 * DAY);
  });

  it("counts severities, recoveries, pages and sitemaps", () => {
    const { current } = derive({
      statusRows: [
        status(at(60), 200, 503),
        status(at(12), 503, 200),
        status(at(5), 200, 404, { pageId: 2 }),
      ],
      fetchRows: [
        fetchRow(30),
        fetchRow(20, { fetchStatus: "error", urlCount: null }),
      ],
    });

    expect(countEvents(current)).toEqual({
      total: 4,
      err: 2,
      warn: 1,
      info: 1,
      recoveries: 1,
      pages: 2,
      sitemaps: 1,
    });
  });

  it("returns the earliest first-seen day as the start of the data", () => {
    const result = derive({
      pages: [
        page(1, { firstSeenDate: "2026-11-15" }),
        page(2, { firstSeenDate: "2026-11-20" }),
      ],
    });
    expect(result.earliestDataDate).toBe("2026-11-15");
    expect(derive({ pages: [] }).earliestDataDate).toBeNull();
  });

  it("lists the newest event first", () => {
    const { current } = derive({
      statusRows: [
        status(at(10), 200, 404),
        status(at(2), 200, 404, { pageId: 2 }),
      ],
    });
    expect(current.map((event) => event.pageCuid)).toEqual([
      "page-2",
      "page-1",
    ]);
  });
});
