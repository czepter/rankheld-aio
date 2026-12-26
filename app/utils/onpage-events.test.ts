import { describe, expect, it } from "vitest";

import type {
  OnpageEvent,
  OnpageEventKind,
} from "~~/shared/types/onpage-events";
import { germanLeftovers } from "../test/english-screen";

import { englishT, germanT } from "../test/locale-t";
import {
  categoryLabel,
  CATEGORY_ORDER,
  dayHeading,
  detailText,
  eventChip,
  eventDetail,
  eventBars,
  eventKpis,
  eventLabel,
  eventLink,
  eventPath,
  eventsCsv,
  eventTime,
  formatDuration,
  formatVital,
  groupByDay,
  matchesFilters,
  severityCounts,
  severityLabel,
  urlListRest,
} from "./onpage-events";

/* Words of this screen that `germanLeftovers` does not know. */
const MORE_GERMAN =
  /\b(Erholung|Wörter|Weiterleitung(en)?|Fehler|Warnung(en)?|Hinweis(e)?|Seite|Gleiche|Änderung|Ziel|Antwortzeit|Inhalt)\b/;

const DOMAIN = "https://example.com";

const event = (extra: Partial<OnpageEvent> = {}): OnpageEvent => ({
  id: "e1",
  kind: "status-changed",
  category: "reachability",
  severity: "warn",
  recovery: false,
  at: "2026-11-29T03:31:00.000Z",
  count: 1,
  pageCuid: "page-1",
  sitemapCuid: null,
  url: "https://example.com/blog/gsc-limits",
  data: { statusFrom: "200", statusTo: "404" },
  ...extra,
});

describe("times and days", () => {
  it("reads times in Berlin", () => {
    expect(eventTime("2026-11-29T04:12:00.000Z")).toBe("05:12");
    expect(eventTime("2026-07-01T04:12:00.000Z")).toBe("06:12");
  });

  it("names today, yesterday and older days", () => {
    const now = new Date("2026-11-29T10:00:00.000Z");
    expect(dayHeading("2026-11-29", now, germanT)).toBe("Heute, 29. November");
    expect(dayHeading("2026-11-28", now, germanT)).toBe(
      "Gestern, 28. November",
    );
    expect(dayHeading("2026-11-27", now, germanT)).toBe("27. November");
  });

  it("groups by Berlin day, so a late evening stays on its own day", () => {
    const now = new Date("2026-11-29T10:00:00.000Z");
    const days = groupByDay(
      [
        event({ id: "a", at: "2026-11-29T04:00:00.000Z" }),
        event({ id: "b", at: "2026-11-28T23:30:00.000Z" }), // 00:30 on the 29th in Berlin
        event({ id: "c", at: "2026-11-28T10:00:00.000Z" }),
      ],
      now,
      germanT,
    );
    expect(
      days.map((day) => [day.heading, day.events.map((e) => e.id)]),
    ).toEqual([
      ["Heute, 29. November", ["a", "b"]],
      ["Gestern, 28. November", ["c"]],
    ]);
  });

  it("says how long something lasted", () => {
    const at = (iso: string) => `2026-11-29T${iso}.000Z`;
    expect(formatDuration(at("04:00:00"), at("04:20:00"), germanT)).toBe(
      "unter einer Stunde",
    );
    expect(formatDuration(at("01:00:00"), at("06:00:00"), germanT)).toBe(
      "5 Stunden",
    );
    expect(
      formatDuration("2026-11-26T04:00:00.000Z", at("04:00:00"), germanT),
    ).toBe("3 Tagen");
    expect(formatDuration(at("04:00:00"), at("04:00:00"), germanT)).toBeNull();
  });
});

describe("rows", () => {
  it("labels kinds and the vital that changed", () => {
    expect(eventLabel(event(), germanT)).toBe("Status geändert");
    expect(
      eventLabel(
        event({ kind: "cwv-worse", data: { metric: "LCP" } }),
        germanT,
      ),
    ).toBe("LCP schlechter");
    expect(
      eventLabel(
        event({ kind: "cwv-better", data: { metric: "INP" } }),
        germanT,
      ),
    ).toBe("INP besser");
  });

  it("formats vitals the German way", () => {
    expect(formatVital("LCP", 2.1)).toBe("2,1 s");
    expect(formatVital("INP", 310.4)).toBe("310 ms");
    expect(formatVital("CLS", 0.25)).toBe("0,25");
  });

  it("writes the second line of a status change and a flapping page", () => {
    expect(detailText(eventDetail(event(), DOMAIN, germanT))).toBe(
      "HTTP 200→404",
    );
    const flapping = event({
      kind: "status-flapping",
      count: 12,
      at: "2026-11-28T03:40:00.000Z",
      data: { statusFrom: "200", statusTo: "500", statusLast: "500" },
    });
    expect(detailText(eventDetail(flapping, DOMAIN, germanT))).toBe(
      "HTTP 200↔500 · instabil, zuletzt 500 um 04:40",
    );
    expect(eventChip(flapping, germanT)).toEqual({
      text: "12× in 24 h",
      hot: true,
    });
  });

  it("mentions the downtime of a recovery only when it is known", () => {
    const recovered = event({
      kind: "recovered",
      at: "2026-11-28T04:35:00.000Z",
      data: {
        statusFrom: "503",
        statusTo: "200",
        downSince: "2026-11-26T04:35:00.000Z",
      },
    });
    expect(detailText(eventDetail(recovered, DOMAIN, germanT))).toBe(
      "HTTP 503→200 · war seit 2 Tagen nicht erreichbar",
    );
    expect(
      detailText(
        eventDetail(
          { ...recovered, data: { statusFrom: "503", statusTo: "200" } },
          DOMAIN,
          germanT,
        ),
      ),
    ).toBe("HTTP 503→200");
  });

  it("writes vitals with both values and ratings", () => {
    const cwv = event({
      kind: "cwv-worse",
      category: "cwv",
      data: {
        metric: "LCP",
        valueFrom: 2.1,
        valueTo: 4.3,
        bucketFrom: "good",
        bucketTo: "poor",
        device: "mobile",
      },
    });
    expect(detailText(eventDetail(cwv, DOMAIN, germanT))).toBe(
      "LCP 2,1 s→4,3 s · gut → schlecht, mobil",
    );
  });

  it("shows canonical and redirect targets as paths", () => {
    const canonical = event({
      kind: "canonical-changed",
      data: {
        canonicalFrom: "https://example.com/de/preise",
        canonicalTo: "https://example.com/preise",
      },
    });
    expect(detailText(eventDetail(canonical, DOMAIN, germanT))).toBe(
      "Canonical /de/preise→/preise",
    );
  });

  it("writes sitemap changes and failure series", () => {
    const changed = event({
      kind: "sitemap-changed",
      pageCuid: null,
      sitemapCuid: "sitemap-1",
      url: "https://example.com/blog/sitemap.xml",
      data: { added: 12, removed: 3, total: 321 },
    });
    expect(detailText(eventDetail(changed, DOMAIN, germanT))).toBe(
      "+12 neue und −3 entfernte URLs · jetzt 321 URLs",
    );
    expect(
      detailText(
        eventDetail(
          { ...changed, data: { added: 1, removed: 0, total: 5 } },
          DOMAIN,
          germanT,
        ),
      ),
    ).toBe("+1 neue URL · jetzt 5 URLs");

    const failing = event({
      kind: "sitemap-unreachable",
      count: 3,
      data: {
        errorMessage: "HTTP 503",
        failingSince: "2026-11-27T04:00:00.000Z",
      },
    });
    expect(detailText(eventDetail(failing, DOMAIN, germanT))).toBe(
      "HTTP 503 · seit 27.11., jeder Versuch schlägt fehl",
    );
    expect(eventChip(failing, germanT)).toEqual({ text: "3×", hot: true });
    expect(eventChip({ ...failing, count: 1 }, germanT)).toBeNull();
    expect(eventChip(event(), germanT)).toBeNull();
  });

  it("counts the URLs a capped list leaves out", () => {
    const changed = event({
      kind: "sitemap-changed",
      data: {
        added: 12,
        removed: 3,
        addedUrls: ["/a", "/b", "/c", "/d", "/e", "/f", "/g", "/h"],
        removedUrls: ["/x", "/y", "/z"],
      },
    });
    expect(urlListRest(changed)).toEqual({ added: 4, removed: 0 });
  });

  it("links pages and sitemaps to their detail pages", () => {
    expect(eventLink(event(), "proj")).toBe(
      "/project/proj/onpage/pages/page-1",
    );
    expect(
      eventLink(
        event({
          pageCuid: null,
          sitemapCuid: "sitemap-abc",
          url: "https://example.com/s.xml",
        }),
        "proj",
      ),
    ).toBe("/project/proj/onpage/sitemaps/sitemap-abc");
  });
});

describe("title rows", () => {
  it("sets the titles in German quotes", () => {
    const changed = event({
      kind: "title-changed",
      category: "content",
      data: { titleFrom: "Alt", titleTo: "Neu" },
    });
    expect(eventLabel(changed, germanT)).toBe("Title geändert");
    expect(detailText(eventDetail(changed, DOMAIN, germanT))).toBe(
      "„Alt“→„Neu“",
    );
    expect(
      detailText(
        eventDetail(
          {
            ...changed,
            kind: "title-removed",
            data: { titleFrom: "Alt", titleTo: "" },
          },
          DOMAIN,
          germanT,
        ),
      ),
    ).toBe("„Alt“→kein Title mehr");
  });
});

describe("rows of the further kinds", () => {
  const line = (extra: Partial<OnpageEvent>) => {
    const row = event(extra);
    return {
      label: eventLabel(row, germanT),
      detail: detailText(eventDetail(row, DOMAIN, germanT)),
    };
  };

  it("writes response time, chains and loops", () => {
    expect(
      line({
        kind: "response-slower",
        data: { msFrom: 640, msTo: 2480 },
      }),
    ).toEqual({
      label: "Antwortzeit schlechter",
      detail:
        "Antwortzeit 640 ms→2.480 ms · Median der letzten 3 Abrufe gegenüber den 3 davor",
    });
    expect(
      line({ kind: "response-faster", data: { msFrom: 12_000, msTo: 900 } })
        .detail,
    ).toContain("12,0 s→900 ms");
    expect(
      line({
        kind: "redirect-chain-longer",
        data: { chainFrom: 1, chainTo: 3 },
      }),
    ).toEqual({
      label: "Weiterleitungskette länger",
      detail: "1 Weiterleitung→3 Weiterleitungen",
    });
    expect(
      line({
        kind: "redirect-loop",
        data: { errorMessage: "Redirect loop at https://example.com/a" },
      }),
    ).toEqual({
      label: "Weiterleitungsschleife",
      /* The stored message is never shown as it is. */
      detail: "Die Weiterleitungen führen im Kreis",
    });
  });

  it("writes the cycle of a loop and the recovery of content", () => {
    expect(
      line({
        kind: "redirect-loop",
        data: {
          cycle: [
            "https://example.com/a",
            "https://example.com/b",
            "https://example.com/a",
          ],
        },
      }).detail,
    ).toBe("/a→/b→/a");
    expect(
      line({ kind: "redirect-loop", data: { hopLimit: true, cycle: [] } })
        .detail,
    ).toContain("Limit");
    expect(line({ kind: "redirect-loop-resolved", data: {} }).label).toBe(
      "Weiterleitungsschleife behoben",
    );
    expect(
      line({
        kind: "content-recovered",
        data: { wordsFrom: 310, wordsTo: 1180, wordsBefore: 1240 },
      }),
    ).toEqual({
      label: "Inhalt wieder da",
      detail: "Wörter 310→1.180 · vorher 1.240",
    });
  });

  it("writes Lighthouse scores and failed runs with their number", () => {
    expect(
      line({
        kind: "lighthouse-dropped",
        data: {
          scoreMetric: "seo",
          scoreFrom: 92,
          scoreTo: 70,
          device: "desktop",
        },
      }),
    ).toEqual({
      label: "Lighthouse-Score gefallen",
      detail: "SEO 92→70 Punkte · Desktop",
    });
    const failed = event({
      kind: "cwv-run-failed",
      count: 3,
      data: { errorMessage: "Lighthouse timeout", device: "mobile" },
    });
    expect(eventLabel(failed, germanT)).toBe("CWV-Messung fehlgeschlagen");
    expect(eventChip(failed, germanT)).toEqual({ text: "3×", hot: true });
    expect(eventChip({ ...failed, count: 1 }, germanT)).toBeNull();
  });

  it("names what a sitemap URL contradicts", () => {
    expect(
      line({ kind: "sitemap-page-conflict", data: { conflict: "404" } }).label,
    ).toBe("In Sitemap, aber 404");
    expect(
      line({
        kind: "sitemap-page-conflict",
        data: { conflict: "Weiterleitung" },
      }).label,
    ).toBe("In Sitemap, aber Weiterleitung");
    expect(line({ kind: "sitemap-page-removed", data: {} }).label).toBe(
      "Aus Sitemap entfernt",
    );
  });

  it("links an audit row to its run and counts its findings", () => {
    const audit = event({
      kind: "audit-new-findings",
      category: "audit",
      pageCuid: null,
      url: "",
      count: 12,
      data: { auditRunCuid: "run-9", newCritical: 2, newWarning: 10 },
    });
    expect(eventLabel(audit, germanT)).toBe("Site-Audit: 12 neue Befunde");
    expect(detailText(eventDetail(audit, DOMAIN, germanT))).toBe(
      "2 kritisch, 10 Warnungen seit dem Audit davor",
    );
    expect(eventLink(audit, "proj-1")).toBe(
      "/project/proj-1/onpage/audit/run-9",
    );
    expect(eventLabel({ ...audit, count: 1 }, germanT)).toBe(
      "Site-Audit: 1 neuer Befund",
    );
  });

  it("words and links a structured data row", () => {
    const row = event({
      kind: "structured-data-new-issues",
      category: "structured-data",
      pageCuid: null,
      url: "",
      count: 3,
      data: {
        auditRunCuid: "run-9",
        structuredFeature: "breadcrumb",
        pages: 3,
      },
    });
    expect(eventLabel(row, germanT)).toBe("Neue Probleme: Navigationspfade");
    expect(detailText(eventDetail(row, DOMAIN, germanT))).toBe(
      "3 Seiten neu betroffen",
    );
    expect(
      detailText(
        eventDetail(
          { ...row, data: { ...row.data, pages: 1 } },
          DOMAIN,
          germanT,
        ),
      ),
    ).toBe("1 Seite neu betroffen");
    expect(eventLink(row, "proj-1")).toBe(
      "/project/proj-1/onpage/audit/run-9?tab=issues&check=structured-data-breadcrumb-errors",
    );
    expect(eventPath(row, DOMAIN, germanT)).toBe("Audit öffnen");
    expect(categoryLabel("structured-data", germanT)).toBe(
      "Strukturierte Daten",
    );
    expect(CATEGORY_ORDER.indexOf("structured-data")).toBe(
      CATEGORY_ORDER.indexOf("content") + 1,
    );
  });

  it("writes content events with German numbers", () => {
    expect(
      line({
        kind: "content-shortened",
        data: { wordsFrom: 1240, wordsTo: 310 },
      }),
    ).toEqual({
      label: "Inhalt stark gekürzt",
      detail: "Wörter 1.240→310 · Hauptinhalt",
    });
    expect(line({ kind: "content-changed", data: {} }).detail).toBe(
      "Der Hauptinhalt hat sich geändert",
    );
    expect(
      line({
        kind: "meta-description-removed",
        data: { metaFrom: "Alt", metaTo: "" },
      }).detail,
    ).toBe("„Alt“→keine Description mehr");
    expect(
      line({
        kind: "h1-multiple",
        data: { h1From: ["Eins"], h1To: ["Eins", "Zwei"] },
      }),
    ).toEqual({ label: "Mehrere H1", detail: "„Eins“→„Eins“, „Zwei“" });
    expect(
      line({ kind: "images-missing-alt", data: { imagesFrom: 2, imagesTo: 7 } })
        .detail,
    ).toBe("Bilder ohne Alt-Text 2→7");
    expect(
      line({
        kind: "internal-links-dropped",
        data: { linksFrom: 1200, linksTo: 40 },
      }),
    ).toEqual({
      label: "Interne Links eingebrochen",
      detail: "Interne Links im Inhalt 1.200→40",
    });
  });

  it("writes the response signals and the rendering of the project", () => {
    expect(
      line({
        kind: "canonical-header-changed",
        data: {
          canonicalFrom: "https://example.com/a",
          canonicalTo: "",
        },
      }),
    ).toEqual({
      label: "Canonical-Header geändert",
      detail: "/a→kein Canonical-Header mehr · HTTP-Header",
    });
    expect(
      line({
        kind: "content-type-changed",
        data: {
          contentTypeFrom: "text/html",
          contentTypeTo: "application/pdf",
        },
      }),
    ).toEqual({
      label: "Content-Type geändert",
      detail: "text/html→application/pdf",
    });
    expect(
      line({
        kind: "page-grown",
        data: { bytesFrom: 400_000, bytesTo: 2_500_000 },
      }),
    ).toEqual({
      label: "Seite stark gewachsen",
      detail: "Antwortgröße 391 KB→2,4 MB",
    });
    expect(
      line({
        kind: "heading-structure-changed",
        data: { headingFrom: "1223", headingTo: "123" },
      }),
    ).toEqual({
      label: "Überschriftenstruktur geändert",
      detail: "H1 H2 H2 H3→H1 H2 H3",
    });
    expect(
      line({
        kind: "rendering-changed",
        data: { renderingFrom: "static", renderingTo: "dynamic" },
      }),
    ).toEqual({
      label: "Rendering geändert",
      detail:
        "Server-Rendering→Client-Rendering · Inhalte erscheinen erst im Browser",
    });
    expect(line({ kind: "page-truncated", data: {} }).label).toBe(
      "Seite abgeschnitten",
    );
  });

  it("shows rows for many pages with a page chip and no URL", () => {
    const frame = event({
      kind: "frame-changed",
      category: "content",
      severity: "warn",
      pageCuid: null,
      url: "",
      count: 1200,
      data: {
        pages: 1200,
        pagesChecked: 1210,
        frameLinksFrom: 24_000,
        frameLinksTo: 12_000,
      },
    });
    expect(eventLabel(frame, germanT)).toBe("Seitenrahmen geändert");
    expect(eventChip(frame, germanT)).toEqual({
      text: "1.200 Seiten",
      hot: false,
    });
    expect(detailText(eventDetail(frame, DOMAIN, germanT))).toBe(
      "Navigation, Kopf- oder Fußbereich auf 1.200 Seiten geändert · interne Links im Rahmen 24.000→12.000",
    );
    expect(eventPath(frame, DOMAIN, germanT)).toBe("Mehrere Seiten");
    expect(eventLink(frame, "proj-1")).toBeNull();

    const many = event({
      kind: "content-changed-many",
      pageCuid: null,
      url: "",
      count: 30,
      data: { pages: 30, wordsDelta: -12 },
    });
    expect(detailText(eventDetail(many, DOMAIN, germanT))).toBe(
      "Gleiche Änderung im Hauptinhalt auf 30 Seiten · je −12 Wörter",
    );
    expect(eventChip(many, germanT)).toEqual({ text: "30 Seiten", hot: false });
  });

  it("puts the new kinds into the CSV like any other row", () => {
    const csv = eventsCsv(
      [event({ kind: "response-slower", data: { msFrom: 640, msTo: 2480 } })],
      DOMAIN,
      germanT,
    );
    expect(csv).toContain("Antwortzeit schlechter");
    expect(csv).toContain("Antwortzeit 640 ms→2.480 ms");
  });
});

describe("filters and numbers", () => {
  const list = [
    event({ id: "1", severity: "err", category: "indexing" }),
    event({ id: "2", severity: "warn" }),
    event({
      id: "3",
      severity: "info",
      url: "https://example.com/tools/ctr",
    }),
  ];
  const none = { severity: "all", category: "all", text: "" } as const;

  it("filters by severity, kind and URL text", () => {
    expect(
      list.filter((e) => matchesFilters(e, { ...none, severity: "err" })),
    ).toHaveLength(1);
    expect(
      list.filter((e) =>
        matchesFilters(e, { ...none, category: "reachability" }),
      ),
    ).toHaveLength(2);
    expect(
      list
        .filter((e) => matchesFilters(e, { ...none, text: " CTR " }))
        .map((e) => e.id),
    ).toEqual(["3"]);
  });

  it("counts severities under the other filters, not under their own", () => {
    expect(severityCounts(list, { ...none, severity: "err" })).toEqual({
      all: 3,
      err: 1,
      warn: 1,
      info: 1,
    });
    expect(severityCounts(list, { ...none, category: "indexing" })).toEqual({
      all: 1,
      err: 1,
      warn: 0,
      info: 0,
    });
  });

  it("builds the four figures with changes against the period before", () => {
    const counts = {
      total: 66,
      err: 6,
      warn: 19,
      info: 41,
      recoveries: 9,
      pages: 48,
      sitemaps: 2,
    };
    const before = { ...counts, err: 2, warn: 19 };
    const kpis = eventKpis(counts, before, 7, germanT);

    expect(kpis[0]).toMatchObject({
      label: "Ereignisse, 7 Tage",
      value: "66",
      note: "auf 48 Seiten und 2 Sitemaps",
    });
    expect(kpis[1]).toMatchObject({
      value: "6",
      change: "+4 gegenüber den 7 Tagen davor",
      tone: "worse",
    });
    expect(kpis[2]).toMatchObject({
      change: "±0 gegenüber den 7 Tagen davor",
      tone: "neutral",
    });
    expect(kpis[3]).toMatchObject({ value: "41", note: "davon 9 Erholungen" });
    expect(
      eventKpis(counts, { ...counts, err: 9 }, 30, germanT)[1],
    ).toMatchObject({
      change: "−3 gegenüber den 30 Tagen davor",
      tone: "better",
    });
  });
});

describe("csv", () => {
  it("writes one row per event with German headings and the text of the row", () => {
    const csv = eventsCsv([event()], DOMAIN, germanT);
    const [header, row] = csv.replace("﻿", "").trim().split("\r\n");

    expect(header).toBe(
      "Zeitpunkt,Schwere,Art,Ereignis,URL,Änderung,Anzahl,Erholung",
    );
    expect(row).toBe(
      "2026-11-29T03:31:00.000Z,Warnung,Erreichbarkeit,Status geändert,https://example.com/blog/gsc-limits,HTTP 200→404,1,nein",
    );
  });
});

describe("bars of events over time", () => {
  /* Noon in Berlin on a Friday. */
  const now = new Date("2026-11-27T11:00:00.000Z");
  const at = (day: string) => `${day}T09:00:00.000Z`;
  const values = (bars?: { value: number }[]) => bars?.map((bar) => bar.value);

  it("sums the count of every event per day, empty days being 0", () => {
    const bars = eventBars(
      [
        event({ at: at("2026-11-27"), count: 3, severity: "err" }),
        event({ at: at("2026-11-27"), count: 1, severity: "info" }),
        event({ at: at("2026-11-25"), count: 2, severity: "warn" }),
        event({ at: at("2026-11-01"), count: 9 }),
      ],
      { days: 7, now, truncated: false },
      germanT,
    );
    expect(values(bars.total)).toEqual([0, 0, 0, 0, 2, 0, 4]);
    expect(values(bars.err)).toEqual([0, 0, 0, 0, 0, 0, 3]);
    expect(values(bars.warn)).toEqual([0, 0, 0, 0, 2, 0, 0]);
    expect(bars.total?.map((bar) => bar.current)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      true,
    ]);
    expect(bars.total?.at(-1)?.label).toBe("27.11.: 4");
  });

  it("buckets by the Berlin day, not the UTC day", () => {
    const bars = eventBars(
      [event({ at: "2026-11-26T23:30:00.000Z", count: 1 })],
      { days: 7, now, truncated: false },
      germanT,
    );
    expect(values(bars.total)).toEqual([0, 0, 0, 0, 0, 0, 1]);
  });

  it("leaves out a series that has no event at all", () => {
    const bars = eventBars(
      [event({ at: at("2026-11-27"), severity: "err" })],
      {
        days: 7,
        now,
        truncated: false,
      },
      germanT,
    );
    expect(Object.keys(bars)).toEqual(["total", "err"]);
  });

  it("buckets 90 days by week, the current week being marked", () => {
    const bars = eventBars(
      [
        event({ at: at("2026-11-27"), count: 2 }),
        event({ at: at("2026-11-23"), count: 1 }),
        event({ at: at("2026-11-22"), count: 5 }),
      ],
      { days: 90, now, truncated: false },
      germanT,
    );
    expect(bars.total).toHaveLength(14);
    expect(values(bars.total)?.slice(-2)).toEqual([5, 3]);
    expect(bars.total?.filter((bar) => bar.current)).toHaveLength(1);
    expect(bars.total?.at(-1)).toMatchObject({
      current: true,
      label: "Woche ab 23.11.: 3",
    });
  });

  it("draws nothing when the answer was cut off", () => {
    expect(
      eventBars(
        [event({ at: at("2026-11-27") })],
        {
          days: 7,
          now,
          truncated: true,
        },
        germanT,
      ),
    ).toEqual({});
  });

  it("hands the bars to the tiles that have them", () => {
    const counts = {
      total: 1,
      err: 0,
      warn: 1,
      info: 0,
      recoveries: 0,
      pages: 1,
      sitemaps: 0,
    };
    const bars = eventBars(
      [event({ at: at("2026-11-27") })],
      {
        days: 7,
        now,
        truncated: false,
      },
      germanT,
    );
    expect(
      eventKpis(counts, counts, 7, germanT, bars).map((kpi) => !!kpi.bars),
    ).toEqual([true, false, true, false]);
  });
});

describe("Search Console events", () => {
  it("orders structured data after content, with its label", () => {
    expect(categoryLabel("structured-data", germanT)).toBe(
      "Strukturierte Daten",
    );
    const order = CATEGORY_ORDER;
    expect(order.indexOf("structured-data")).toBe(order.indexOf("content") + 1);
  });

  it("words the index events with Google's reason in German", () => {
    const lost = event({
      kind: "google-index-lost",
      category: "indexing",
      data: {
        coverageFrom: "Submitted and indexed",
        coverageTo: "Crawled - currently not indexed",
      },
    });
    expect(eventLabel(lost, germanT)).toBe("Aus dem Google-Index gefallen");
    expect(detailText(eventDetail(lost, DOMAIN, germanT))).toBe(
      "Google: Gesendet und indexiert→Gecrawlt, zurzeit nicht indexiert",
    );
  });

  it("shows the Google canonical as a path", () => {
    const changed = event({
      kind: "google-canonical-changed",
      category: "indexing",
      data: {
        googleCanonicalFrom: "https://example.com/a",
        googleCanonicalTo: "https://example.com/b",
      },
    });
    expect(detailText(eventDetail(changed, DOMAIN, germanT))).toBe(
      "Google wählt als Canonical /a→/b",
    );
  });

  it("lists new rich result problems under their German type", () => {
    const issues = event({
      kind: "rich-result-issues-new",
      category: "structured-data",
      data: {
        issueCount: 6,
        newIssues: [
          { type: "Breadcrumbs", severity: "ERROR", message: "Feld fehlt" },
        ],
      },
    });
    expect(detailText(eventDetail(issues, DOMAIN, germanT))).toBe(
      "6 neue Probleme: Navigationspfade, Feld fehlt …",
    );
    expect(eventLabel(issues, germanT)).toBe(
      "Neue Probleme bei strukturierten Daten",
    );
  });

  it("words the sitemap counts and links to the sitemap", () => {
    const errors = event({
      kind: "gsc-sitemap-errors",
      category: "sitemaps",
      pageCuid: null,
      sitemapCuid: "abc",
      url: "https://example.com/sitemap.xml",
      data: { countFrom: 0, countTo: 3 },
    });
    expect(detailText(eventDetail(errors, DOMAIN, germanT))).toBe(
      "Fehler laut Search Console 0→3",
    );
    expect(eventLink(errors, "proj")).toContain("/onpage/sitemaps/");
    expect(
      detailText(
        eventDetail(
          event({
            kind: "gsc-sitemap-warnings",
            data: { countFrom: 1, countTo: 2 },
          }),
          DOMAIN,
          germanT,
        ),
      ),
    ).toBe("Warnungen laut Search Console 1→2");
  });
});

/* ── Both languages ────────────────────────────────────────────────────── */

/* One event of every kind, with the data its detail line reads. The type
   makes a new kind a compile error here until it is listed. */
const EVERY_KIND: Record<OnpageEventKind, Partial<OnpageEvent>> = {
  "status-changed": { data: { statusFrom: "200", statusTo: "Fehler" } },
  "status-flapping": {
    count: 4,
    data: { statusFrom: "200", statusTo: "500", statusLast: "Fehler" },
  },
  recovered: {
    data: {
      statusFrom: "Fehler",
      statusTo: "200",
      downSince: "2026-11-27T03:00:00.000Z",
    },
  },
  "noindex-set": { data: { robotsFrom: null, robotsTo: "noindex" } },
  "noindex-removed": { data: { robotsFrom: "noindex", robotsTo: null } },
  "canonical-changed": {
    data: { canonicalFrom: "/a", canonicalTo: "/b" },
  },
  "robots-blocked": {},
  "robots-allowed": {},
  "redirect-target-changed": { data: { targetFrom: "/a", targetTo: "/b" } },
  "cwv-worse": {
    data: {
      metric: "LCP",
      valueFrom: 2,
      valueTo: 4.1,
      bucketFrom: "good",
      bucketTo: "poor",
      device: "mobile",
    },
  },
  "cwv-better": {
    data: {
      metric: "INP",
      valueFrom: 600,
      valueTo: 180,
      bucketFrom: "poor",
      bucketTo: "needs-improvement",
      device: "desktop",
    },
  },
  "sitemap-unreachable": {
    count: 3,
    data: { failingSince: "2026-11-25T03:00:00.000Z" },
  },
  "sitemap-recovered": {
    data: { total: 1200, failingSince: "2026-11-25T03:00:00.000Z" },
  },
  "sitemap-changed": { data: { added: 5, removed: 1, total: 900 } },
  "page-discovered": {},
  "title-changed": { data: { titleFrom: "Old", titleTo: "New" } },
  "title-removed": { data: { titleFrom: "Old" } },
  "response-slower": { data: { msFrom: 300, msTo: 1900 } },
  "response-faster": { data: { msFrom: 1900, msTo: 300 } },
  "redirect-chain-longer": { data: { chainFrom: 1, chainTo: 3 } },
  "redirect-loop": { data: { hopLimit: true } },
  "redirect-loop-resolved": {},
  "content-recovered": {
    data: { wordsFrom: 10, wordsTo: 900, wordsBefore: 950 },
  },
  "lighthouse-dropped": {
    data: {
      scoreMetric: "seo",
      scoreFrom: 98,
      scoreTo: 80,
      device: "mobile",
    },
  },
  "lighthouse-rose": {
    data: {
      scoreMetric: "performance",
      scoreFrom: 60,
      scoreTo: 90,
      device: "desktop",
    },
  },
  "cwv-run-failed": { count: 2, data: { device: "desktop" } },
  "sitemap-page-conflict": { data: { conflict: "Weiterleitung" } },
  "sitemap-page-removed": {},
  "audit-new-findings": {
    count: 5,
    pageCuid: null,
    data: { newCritical: 2, newWarning: 1, newInfo: 2, auditRunCuid: "run" },
  },
  "content-shortened": { data: { wordsFrom: 900, wordsTo: 100 } },
  "content-changed": { data: { wordsFrom: 100, wordsTo: 120 } },
  "content-changed-many": {
    count: 30,
    pageCuid: null,
    data: { pages: 30, wordsDelta: -2 },
  },
  "meta-description-changed": { data: { metaFrom: "Old", metaTo: "New" } },
  "meta-description-removed": { data: { metaFrom: "Old" } },
  "h1-changed": { data: { h1From: ["Old"], h1To: ["New"] } },
  "h1-removed": { data: { h1From: ["Old"], h1To: [] } },
  "h1-multiple": { data: { h1From: ["One"], h1To: ["One", "Two"] } },
  "images-missing-alt": { data: { imagesFrom: 0, imagesTo: 4 } },
  "internal-links-dropped": { data: { linksFrom: 40, linksTo: 2 } },
  "frame-changed": {
    count: 12,
    pageCuid: null,
    data: { pages: 12, frameLinksFrom: 10, frameLinksTo: 4 },
  },
  "canonical-header-changed": { data: { canonicalFrom: "/a" } },
  "content-type-changed": {
    data: { contentTypeFrom: "text/html", contentTypeTo: "text/plain" },
  },
  "rendering-changed": {
    data: { renderingFrom: "static", renderingTo: "dynamic" },
  },
  "page-truncated": {},
  "page-untruncated": {},
  "page-grown": { data: { bytesFrom: 1024, bytesTo: 3_000_000 } },
  "heading-structure-changed": {
    data: { headingFrom: "1223", headingTo: undefined },
  },
  "google-index-lost": {
    data: {
      coverageFrom: "Submitted and indexed",
      coverageTo: "Crawled - currently not indexed",
    },
  },
  "google-index-gained": {
    data: { coverageFrom: null, coverageTo: "Something new from Google" },
  },
  "google-index-reason-changed": {
    data: { coverageFrom: "Soft 404", coverageTo: "Not found (404)" },
  },
  "google-canonical-changed": {
    data: { googleCanonicalFrom: "/a", googleCanonicalTo: "/b" },
  },
  "rich-result-issues-new": {
    data: {
      issueCount: 2,
      newIssues: [
        { type: "Product snippets", severity: "ERROR", message: "Missing" },
      ],
    },
  },
  "rich-result-issues-resolved": { data: { issueCount: 3 } },
  "gsc-sitemap-errors": { data: { countFrom: 0, countTo: 3 } },
  "gsc-sitemap-warnings": { data: { countFrom: 0, countTo: 3 } },
  "gsc-sitemap-errors-resolved": { data: { countFrom: 3, countTo: 0 } },
  "structured-data-new-issues": {
    count: 4,
    pageCuid: null,
    data: { pages: 1, structuredFeature: "breadcrumb", auditRunCuid: "run" },
  },
};

const everyEvent = () =>
  (Object.keys(EVERY_KIND) as OnpageEventKind[]).map((kind) =>
    event({ id: kind, kind, ...EVERY_KIND[kind] }),
  );

/* The words of an event as one reader sees them. */
const readEvent = (row: OnpageEvent, t: typeof englishT) =>
  [
    eventLabel(row, t),
    detailText(eventDetail(row, DOMAIN, t)),
    eventChip(row, t)?.text ?? "",
    eventPath({ ...row, url: "" }, DOMAIN, t),
    categoryLabel(row.category, t),
    severityLabel(row.severity, t),
  ].join(" | ");

describe("in two languages", () => {
  it("has a label and a detail line in English for every kind", () => {
    for (const row of everyEvent()) {
      const read = readEvent(row, englishT);
      /* An unknown key is read back as itself. */
      expect(read, row.kind).not.toContain("onpageEvents.");
      expect(read, row.kind).not.toContain("googleIndex.");
      expect(germanLeftovers(read), row.kind).toEqual([]);
      expect(read, row.kind).not.toMatch(MORE_GERMAN);
    }
  });

  it("has a label and a detail line in German for every kind", () => {
    for (const row of everyEvent()) {
      const read = readEvent(row, germanT);
      expect(read, row.kind).not.toContain("onpageEvents.");
      expect(read, row.kind).not.toContain("googleIndex.");
    }
  });

  it("words what the server names in German", () => {
    const status = event({
      data: { statusFrom: "200", statusTo: "Fehler" },
    });
    expect(detailText(eventDetail(status, DOMAIN, germanT))).toBe(
      "HTTP 200→Fehler",
    );
    expect(detailText(eventDetail(status, DOMAIN, englishT))).toBe(
      "HTTP 200→Error",
    );
    const conflict = event({
      kind: "sitemap-page-conflict",
      data: { conflict: "Weiterleitung" },
    });
    expect(eventLabel(conflict, germanT)).toBe(
      "In Sitemap, aber Weiterleitung",
    );
    expect(eventLabel(conflict, englishT)).toBe("In sitemap, but redirected");
    expect(
      eventLabel({ ...conflict, data: { conflict: "404" } }, englishT),
    ).toBe("In sitemap, but 404");
    expect(
      detailText(
        eventDetail(
          { ...conflict, data: { conflict: "404" } },
          DOMAIN,
          englishT,
        ),
      ),
    ).toBe("The page answers with 404, but is newly listed in a sitemap");
  });

  it("reads like English where the order of the words differs", () => {
    const row = (kind: OnpageEventKind) =>
      event({ id: kind, kind, ...EVERY_KIND[kind] });
    const detail = (kind: OnpageEventKind) =>
      detailText(eventDetail(row(kind), DOMAIN, englishT));
    expect(detail("sitemap-changed")).toBe(
      "+5 new and −1 removed URLs · now 900 URLs",
    );
    expect(detail("frame-changed")).toBe(
      "Navigation, header or footer changed on 12 pages · internal links in the frame 10→4",
    );
    expect(detail("content-changed-many")).toBe(
      "Same change in the main content on 30 pages · −2 words each",
    );
    expect(detail("audit-new-findings")).toBe(
      "2 critical, 1 warnings, 2 notices since the audit before",
    );
    expect(detail("recovered")).toBe(
      "HTTP Error→200 · was unreachable for 2 days",
    );
    expect(detail("title-changed")).toBe("“Old”→“New”");
    expect(detail("title-removed")).toBe("“Old”→no title anymore");
    expect(detail("google-index-lost")).toBe(
      "Google: Submitted and indexed→Crawled, currently not indexed",
    );
    expect(detail("google-index-gained")).toBe(
      "Google: unknown→Something new from Google",
    );
    expect(detail("rich-result-issues-new")).toBe(
      "2 new problems: Product snippets, Missing …",
    );
    expect(eventLabel(row("audit-new-findings"), englishT)).toBe(
      "Site audit: 5 new findings",
    );
    expect(eventLabel(row("cwv-worse"), englishT)).toBe("LCP worse");
    expect(eventChip(row("status-flapping"), englishT)).toEqual({
      text: "4× in 24 h",
      hot: true,
    });
    expect(
      eventPath({ ...row("frame-changed"), url: "" }, DOMAIN, englishT),
    ).toBe("Several pages");
  });

  it("names the days, the counts and the bars in English", () => {
    const now = new Date("2026-11-29T10:00:00.000Z");
    expect(dayHeading("2026-11-29", now, englishT)).toBe("Today, 29. November");
    expect(dayHeading("2026-11-28", now, englishT)).toBe(
      "Yesterday, 28. November",
    );
    expect(
      formatDuration(
        "2026-11-29T04:00:00.000Z",
        "2026-11-29T04:20:00.000Z",
        englishT,
      ),
    ).toBe("under an hour");
    const counts = {
      total: 7,
      err: 2,
      warn: 3,
      info: 2,
      recoveries: 1,
      pages: 5,
      sitemaps: 1,
    };
    const kpis = eventKpis(counts, { ...counts, err: 1 }, 30, englishT);
    expect(kpis.map((kpi) => kpi.label)).toEqual([
      "Events, 30 days",
      "Errors",
      "Warnings",
      "Notices",
    ]);
    expect(kpis[0]!.note).toBe("on 5 pages and 1 sitemap");
    expect(kpis[1]!.change).toBe("+1 against the 30 days before");
    expect(kpis[3]!.note).toBe("of which 1 recovery");
    const bars = eventBars(
      [event({ at: "2026-11-27T10:00:00.000Z" })],
      { days: 90, now, truncated: false },
      englishT,
    );
    expect(bars.total!.at(-1)!.label).toMatch(/^Week from /);
    expect(eventKpis(counts, counts, 7, germanT)[0]!.label).toBe(
      "Ereignisse, 7 Tage",
    );
  });

  it("writes the export in the page's language", () => {
    const csv = eventsCsv([event({ recovery: true })], DOMAIN, englishT);
    expect(csv.split("\r\n")[0]).toContain(
      "Time,Severity,Type,Event,URL,Change,Count,Recovery",
    );
    expect(csv).toContain("Status changed");
    expect(csv).toContain("yes");
    expect(germanLeftovers(csv)).toEqual([]);
  });
});
