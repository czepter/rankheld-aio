import { describe, expect, it } from "vitest";

import type { GscSitemapEventRow } from "#server/repositories/gsc-sitemap-event.repo";
import type { InspectionReadingRow } from "#server/repositories/page-inspection-event.repo";
import type { PageIdentityRow } from "#server/repositories/page.repo";

import {
  deriveGscSitemapEvents,
  deriveIndexingEvents,
  deriveRichResultEvents,
} from "../derive-google";

const DAY = 86_400_000;
const T0 = Date.parse("2026-11-20T03:40:00.000Z");
const day = (n: number) => T0 + n * DAY;

const page: PageIdentityRow = {
  id: 1,
  cuid: "page-1",
  url: "https://example.com/a",
  title: null,
  firstSeenDate: "2026-01-01",
  createdAt: new Date("2026-01-01T00:00:00Z"),
  statusCode: 200,
  redirectCount: null,
  metaRobots: null,
  xRobotsTag: null,
};
const pages = new Map([[page.id, page]]);

const reading = (
  capturedMs: number,
  extra: Partial<InspectionReadingRow> = {},
): InspectionReadingRow => ({
  pageId: 1,
  capturedMs,
  verdict: "PASS",
  coverageState: "Submitted and indexed",
  googleCanonical: "https://example.com/a",
  richResultIssues: null,
  errorMessage: null,
  ...extra,
});

const failed = (capturedMs: number): InspectionReadingRow =>
  reading(capturedMs, {
    verdict: null,
    coverageState: null,
    googleCanonical: null,
    errorMessage: "Quota",
  });

describe("deriveIndexingEvents", () => {
  it("emits nothing for a first inspection or an unchanged one", () => {
    expect(deriveIndexingEvents([reading(day(0))], pages)).toEqual([]);
    expect(
      deriveIndexingEvents([reading(day(0)), reading(day(3))], pages),
    ).toEqual([]);
  });

  it("reports a page that fell out of the index, with the state before and now", () => {
    const [event, ...rest] = deriveIndexingEvents(
      [
        reading(day(0)),
        reading(day(3), {
          verdict: "NEUTRAL",
          coverageState: "Crawled - currently not indexed",
        }),
      ],
      pages,
    );
    expect(rest).toEqual([]);
    expect(event).toMatchObject({
      kind: "google-index-lost",
      category: "indexing",
      severity: "warn",
      recovery: false,
      pageCuid: "page-1",
      at: new Date(day(3)).toISOString(),
      data: {
        coverageFrom: "Submitted and indexed",
        coverageTo: "Crawled - currently not indexed",
      },
    });
    expect(event?.id).toBe(`google-index-lost:page-1:${day(3)}`);
  });

  it("reports a page that came into the index as a recovery", () => {
    const [event] = deriveIndexingEvents(
      [
        reading(day(0), {
          verdict: "NEUTRAL",
          coverageState: "Discovered - currently not indexed",
        }),
        reading(day(3)),
      ],
      pages,
    );
    expect(event).toMatchObject({
      kind: "google-index-gained",
      severity: "info",
      recovery: true,
    });
  });

  it("reports a changed reason only when the page stays out of the index", () => {
    const rows = [
      reading(day(0), {
        verdict: "NEUTRAL",
        coverageState: "Discovered - currently not indexed",
      }),
      reading(day(3), {
        verdict: "NEUTRAL",
        coverageState: "Crawled - currently not indexed",
      }),
      reading(day(6), {
        verdict: "NEUTRAL",
        coverageState: "Crawled - currently not indexed",
      }),
    ];
    const events = deriveIndexingEvents(rows, pages);
    expect(events.map((event) => event.kind)).toEqual([
      "google-index-reason-changed",
    ]);
  });

  it("skips failed calls and compares across them", () => {
    const events = deriveIndexingEvents(
      [
        reading(day(0)),
        failed(day(3)),
        reading(day(6), {
          verdict: "FAIL",
          coverageState: "Not found (404)",
        }),
      ],
      pages,
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "google-index-lost",
      at: new Date(day(6)).toISOString(),
    });
    // A failure alone, between two equal readings, is no change.
    expect(
      deriveIndexingEvents(
        [reading(day(0)), failed(day(3)), reading(day(6))],
        pages,
      ),
    ).toEqual([]);
  });

  it("ignores partial and unspecified verdicts instead of reading them as a change", () => {
    const events = deriveIndexingEvents(
      [
        reading(day(0)),
        reading(day(3), { verdict: "VERDICT_UNSPECIFIED" }),
        reading(day(5), { verdict: "PARTIAL" }),
        reading(day(6)),
      ],
      pages,
    );
    expect(events).toEqual([]);
  });

  it("reports a canonical Google chose differently, both known", () => {
    const events = deriveIndexingEvents(
      [
        reading(day(0)),
        reading(day(3), { googleCanonical: "https://example.com/b" }),
        reading(day(6), { googleCanonical: null }),
      ],
      pages,
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "google-canonical-changed",
      severity: "warn",
      data: {
        googleCanonicalFrom: "https://example.com/a",
        googleCanonicalTo: "https://example.com/b",
      },
    });
  });

  it("ignores pages it does not know", () => {
    expect(
      deriveIndexingEvents(
        [
          reading(day(0), { pageId: 9 }),
          reading(day(3), { pageId: 9, verdict: "FAIL" }),
        ],
        pages,
      ),
    ).toEqual([]);
  });
});

describe("deriveRichResultEvents", () => {
  const issue = (message: string, severity: "ERROR" | "WARNING" = "ERROR") => ({
    type: "Breadcrumbs",
    severity,
    message,
  });

  it("reports new issues with a count and a sample", () => {
    const six = Array.from({ length: 6 }, (_, index) =>
      issue(`Problem ${index}`, "WARNING"),
    );
    const events = deriveRichResultEvents(
      [
        reading(day(0), { richResultIssues: [] }),
        reading(day(3), { richResultIssues: six }),
      ],
      pages,
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "rich-result-issues-new",
      category: "structured-data",
      severity: "warn",
      data: { issueCount: 6 },
    });
    expect(events[0]?.data.newIssues).toHaveLength(5);
  });

  it("is an error when a new issue is an error, and lists errors first", () => {
    const [event] = deriveRichResultEvents(
      [
        reading(day(0), { richResultIssues: [issue("Old", "WARNING")] }),
        reading(day(3), {
          richResultIssues: [
            issue("Old", "WARNING"),
            issue("Fresh warning", "WARNING"),
            issue("Fresh error"),
          ],
        }),
      ],
      pages,
    );
    expect(event?.severity).toBe("err");
    expect(event?.data.issueCount).toBe(2);
    expect(event?.data.newIssues?.[0]?.message).toBe("Fresh error");
  });

  it("reports resolved only when everything is gone", () => {
    const events = deriveRichResultEvents(
      [
        reading(day(0), { richResultIssues: [issue("A"), issue("B")] }),
        reading(day(3), { richResultIssues: [issue("A")] }),
        reading(day(6), { richResultIssues: [] }),
      ],
      pages,
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "rich-result-issues-resolved",
      severity: "info",
      recovery: true,
      data: { issueCount: 1 },
    });
  });

  it("does not read a missing section or a failed call as a change", () => {
    expect(
      deriveRichResultEvents(
        [
          reading(day(0), { richResultIssues: [issue("A")] }),
          reading(day(3), { richResultIssues: null }),
          failed(day(4)),
          reading(day(6), { richResultIssues: [issue("A")] }),
        ],
        pages,
      ),
    ).toEqual([]);
    expect(
      deriveRichResultEvents(
        [reading(day(0), { richResultIssues: [issue("A")] })],
        pages,
      ),
    ).toEqual([]);
  });
});

describe("deriveGscSitemapEvents", () => {
  const sitemap = (
    ms: number,
    errors: number,
    warnings: number,
    path = "https://example.com/sitemap.xml",
  ): GscSitemapEventRow => ({
    projectId: 1,
    gscPropertyId: 1,
    path,
    capturedAt: new Date(ms),
    lastSubmitted: null,
    lastDownloaded: null,
    isPending: false,
    isSitemapsIndex: false,
    errors,
    warnings,
    submittedUrls: 10,
  });
  const cuidOf = (path: string) => `cuid:${path}`;

  it("emits nothing for a first listing", () => {
    expect(deriveGscSitemapEvents([sitemap(day(0), 3, 2)], cuidOf)).toEqual([]);
  });

  it("reports rising errors and warnings, including from zero", () => {
    const events = deriveGscSitemapEvents(
      [sitemap(day(0), 0, 0), sitemap(day(1), 2, 1), sitemap(day(2), 2, 1)],
      cuidOf,
    );
    expect(events.map((event) => event.kind).sort()).toEqual([
      "gsc-sitemap-errors",
      "gsc-sitemap-warnings",
    ]);
    const errors = events.find((event) => event.kind === "gsc-sitemap-errors");
    expect(errors).toMatchObject({
      category: "sitemaps",
      severity: "err",
      pageCuid: null,
      sitemapCuid: "cuid:https://example.com/sitemap.xml",
      url: "https://example.com/sitemap.xml",
      data: { countFrom: 0, countTo: 2 },
    });
  });

  it("reports errors going to zero as a recovery, and keeps paths apart", () => {
    const events = deriveGscSitemapEvents(
      [
        sitemap(day(0), 4, 0),
        sitemap(day(1), 0, 0),
        sitemap(day(0), 0, 0, "https://example.com/b.xml"),
        sitemap(day(1), 0, 0, "https://example.com/b.xml"),
      ],
      cuidOf,
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "gsc-sitemap-errors-resolved",
      severity: "info",
      recovery: true,
      data: { countFrom: 4, countTo: 0 },
    });
  });

  it("does not report fewer errors that are not zero", () => {
    expect(
      deriveGscSitemapEvents(
        [sitemap(day(0), 4, 0), sitemap(day(1), 1, 0)],
        cuidOf,
      ),
    ).toEqual([]);
  });
});
