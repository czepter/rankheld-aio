/**
 * How OnPage events read on the page: labels, the two lines of a row, the
 * day groups and the CSV. The server sends kinds and data; the words are
 * chosen here.
 */
import { serializeCsv, type ExportColumn } from "~~/shared/utils/table-export";
import type {
  CwvBucket,
  OnpageEvent,
  OnpageEventCategory,
  OnpageEventCounts,
  OnpageEventKind,
  OnpageEventSeverity,
} from "~~/shared/types/onpage-events";

import { weekStartIso } from "~~/shared/utils/competitor-board";

import { coverageLabel, richResultLabel } from "./google-index";
import { shiftIsoDay } from "./iso-day";
import { displayProjectRelativeUrl } from "./prototype-format";
import { formatShortDay } from "./rh-chart";
import type { SectionKpi } from "./section-state";
import { projectPagePath } from "./project-page-paths";
import {
  STRUCTURED_DATA_CHECK_IDS,
  type StructuredDataGroup,
} from "~~/shared/types/structured-data";
import { projectSitemapPath } from "~~/shared/utils/project-sitemap-paths";

const TIME_ZONE = "Europe/Berlin";
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/* ── Words ─────────────────────────────────────────────────────────────── */

export const CATEGORY_LABELS: Record<OnpageEventCategory, string> = {
  reachability: "Erreichbarkeit",
  indexing: "Indexierung",
  redirects: "Weiterleitungen",
  cwv: "Core Web Vitals",
  sitemaps: "Sitemaps",
  content: "Inhalt",
  "structured-data": "Strukturierte Daten",
  audit: "Site-Audit",
};

export const CATEGORY_ORDER: OnpageEventCategory[] = [
  "reachability",
  "indexing",
  "redirects",
  "cwv",
  "sitemaps",
  "content",
  "structured-data",
  "audit",
];

const STRUCTURED_DATA_NAMES: Record<StructuredDataGroup, string> = {
  "invalid-json": "Ungültiges JSON-LD",
  breadcrumb: "Navigationspfade",
  "product-snippet": "Produkt-Snippets",
  "merchant-listing": "Händlereinträge",
};

const KIND_LABELS: Record<
  Exclude<
    OnpageEventKind,
    | "cwv-worse"
    | "cwv-better"
    | "audit-new-findings"
    | "sitemap-page-conflict"
    | "structured-data-new-issues"
  >,
  string
> = {
  "status-changed": "Status geändert",
  "status-flapping": "Status wechselt",
  recovered: "Wieder erreichbar",
  "noindex-set": "noindex gesetzt",
  "noindex-removed": "noindex entfernt",
  "canonical-changed": "Canonical geändert",
  "robots-blocked": "robots.txt blockiert",
  "robots-allowed": "robots.txt freigegeben",
  "redirect-target-changed": "Weiterleitungsziel geändert",
  "sitemap-unreachable": "Sitemap nicht erreichbar",
  "sitemap-recovered": "Sitemap wieder erreichbar",
  "sitemap-changed": "Sitemap geändert",
  "page-discovered": "Neue Seite entdeckt",
  "title-changed": "Title geändert",
  "title-removed": "Title entfernt",
  "response-slower": "Antwortzeit schlechter",
  "response-faster": "Antwortzeit besser",
  "redirect-chain-longer": "Weiterleitungskette länger",
  "redirect-loop": "Weiterleitungsschleife",
  "redirect-loop-resolved": "Weiterleitungsschleife behoben",
  "content-recovered": "Inhalt wieder da",
  "lighthouse-dropped": "Lighthouse-Score gefallen",
  "lighthouse-rose": "Lighthouse-Score gestiegen",
  "cwv-run-failed": "CWV-Messung fehlgeschlagen",
  "sitemap-page-removed": "Aus Sitemap entfernt",
  "content-shortened": "Inhalt stark gekürzt",
  "content-changed": "Inhalt geändert",
  "content-changed-many": "Inhalt geändert",
  "meta-description-changed": "Meta Description geändert",
  "meta-description-removed": "Meta Description entfernt",
  "h1-changed": "H1 geändert",
  "h1-removed": "H1 entfernt",
  "h1-multiple": "Mehrere H1",
  "images-missing-alt": "Bilder ohne Alt-Text",
  "internal-links-dropped": "Interne Links eingebrochen",
  "frame-changed": "Seitenrahmen geändert",
  "canonical-header-changed": "Canonical-Header geändert",
  "content-type-changed": "Content-Type geändert",
  "rendering-changed": "Rendering geändert",
  "page-truncated": "Seite abgeschnitten",
  "page-untruncated": "Seite wieder vollständig",
  "page-grown": "Seite stark gewachsen",
  "heading-structure-changed": "Überschriftenstruktur geändert",
  "google-index-lost": "Aus dem Google-Index gefallen",
  "google-index-gained": "In den Google-Index aufgenommen",
  "google-index-reason-changed": "Grund für Nicht-Indexierung geändert",
  "google-canonical-changed": "Google-Canonical geändert",
  "rich-result-issues-new": "Neue Probleme bei strukturierten Daten",
  "rich-result-issues-resolved": "Probleme bei strukturierten Daten behoben",
  "gsc-sitemap-errors": "Search Console meldet Sitemap-Fehler",
  "gsc-sitemap-warnings": "Search Console meldet Sitemap-Warnungen",
  "gsc-sitemap-errors-resolved": "Sitemap-Fehler in Search Console behoben",
};

export const SEVERITY_LABELS: Record<OnpageEventSeverity, string> = {
  err: "Fehler",
  warn: "Warnung",
  info: "Hinweis",
};

export function eventLabel(event: OnpageEvent): string {
  if (event.kind === "cwv-worse" || event.kind === "cwv-better") {
    return `${event.data.metric} ${event.kind === "cwv-worse" ? "schlechter" : "besser"}`;
  }
  if (event.kind === "audit-new-findings") {
    return `Site-Audit: ${plural(event.count, "neuer Befund", "neue Befunde")}`;
  }
  if (event.kind === "structured-data-new-issues") {
    const group = event.data.structuredFeature;
    return `Neue Probleme: ${group ? STRUCTURED_DATA_NAMES[group] : "Strukturierte Daten"}`;
  }
  if (event.kind === "sitemap-page-conflict") {
    return `In Sitemap, aber ${event.data.conflict ?? "auffällig"}`;
  }
  return KIND_LABELS[event.kind];
}

/* ── Numbers and times ─────────────────────────────────────────────────── */

const decimal = (value: number, digits: number) =>
  value.toLocaleString("de-DE", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

const BUCKET_LABELS: Record<CwvBucket, string> = {
  good: "gut",
  "needs-improvement": "verbesserungswürdig",
  poor: "schlecht",
};

/** "2,1 s", "310 ms", "0,25" */
export function formatVital(metric: string | undefined, value: number): string {
  if (metric === "LCP") return `${decimal(value, 1)} s`;
  if (metric === "INP") return `${decimal(Math.round(value), 0)} ms`;
  return decimal(value, 2);
}

const clock = new Intl.DateTimeFormat("de-DE", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: TIME_ZONE,
});

const dayKeyFormat = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  timeZone: TIME_ZONE,
});

const dayName = new Intl.DateTimeFormat("de-DE", {
  day: "numeric",
  month: "long",
  timeZone: TIME_ZONE,
});

const shortDay = new Intl.DateTimeFormat("de-DE", {
  day: "2-digit",
  month: "2-digit",
  timeZone: TIME_ZONE,
});

/** "05:12", as the project's checks are read in Berlin. */
export const eventTime = (iso: string) => clock.format(new Date(iso));

/** The calendar day in Berlin, "2026-11-29". */
export const berlinDay = (value: string | number | Date) =>
  dayKeyFormat.format(new Date(value));

/** "27.11." */
export const shortDate = (iso: string) => shortDay.format(new Date(iso));

/** "2 Tage", "5 Stunden" */
export function formatDuration(fromIso: string, toIso: string): string | null {
  const span = Date.parse(toIso) - Date.parse(fromIso);
  if (!Number.isFinite(span) || span <= 0) return null;
  if (span < HOUR_MS) return "unter einer Stunde";
  if (span < DAY_MS) {
    const hours = Math.round(span / HOUR_MS);
    return hours === 1 ? "einer Stunde" : `${hours} Stunden`;
  }
  const days = Math.round(span / DAY_MS);
  return days === 1 ? "einem Tag" : `${days} Tagen`;
}

/* ── Rows ──────────────────────────────────────────────────────────────── */

export type DetailPart =
  | { kind: "text"; text: string }
  | { kind: "strong"; text: string }
  | { kind: "arrow"; text: string };

const text = (value: string): DetailPart => ({ kind: "text", text: value });
const strong = (value: string): DetailPart => ({ kind: "strong", text: value });
const arrow = (value = "→"): DetailPart => ({ kind: "arrow", text: value });

const statusText = (state: string | undefined) => state ?? "—";
const formatCount = (value: number | undefined) =>
  value === undefined ? "—" : value.toLocaleString("de-DE");
/** "1.240 ms", or "2,4 s" from ten seconds up. */
const formatMs = (value: number | undefined) =>
  value === undefined
    ? "—"
    : value >= 10_000
      ? `${decimal(value / 1000, 1)} s`
      : `${value.toLocaleString("de-DE")} ms`;
/** "1,2 MB", "340 KB". */
const formatBytes = (value: number | undefined) =>
  value === undefined
    ? "—"
    : value >= 1024 * 1024
      ? `${decimal(value / (1024 * 1024), 1)} MB`
      : `${Math.round(value / 1024).toLocaleString("de-DE")} KB`;
/** "1223" as "H1 H2 H2 H3". */
const headingOutline = (value: string | undefined) =>
  value ? [...value].map((level) => `H${level}`).join(" ") : "keine";
const RENDERING_LABELS: Record<string, string> = {
  static: "Server-Rendering",
  dynamic: "Client-Rendering",
  auto: "automatisch",
};
const h1Text = (value: readonly string[] | undefined) =>
  value?.length ? value.map((entry) => `„${entry}“`).join(", ") : "—";

/** The second line of a row, split so the values can be set apart. */
export function eventDetail(event: OnpageEvent, domain: string): DetailPart[] {
  const { data } = event;
  const path = (url: string | undefined) =>
    url ? displayProjectRelativeUrl(url, domain) : "—";

  switch (event.kind) {
    case "status-changed":
      return [
        text("HTTP "),
        strong(statusText(data.statusFrom)),
        arrow(),
        strong(statusText(data.statusTo)),
      ];
    case "status-flapping":
      return [
        text("HTTP "),
        strong(statusText(data.statusFrom)),
        arrow("↔"),
        strong(statusText(data.statusTo)),
        text(
          ` · instabil, zuletzt ${statusText(data.statusLast)} um ${eventTime(event.at)}`,
        ),
      ];
    case "recovered": {
      const down = data.downSince
        ? formatDuration(data.downSince, event.at)
        : null;
      return [
        text("HTTP "),
        strong(statusText(data.statusFrom)),
        arrow(),
        strong(statusText(data.statusTo)),
        ...(down ? [text(` · war seit ${down} nicht erreichbar`)] : []),
      ];
    }
    case "noindex-set":
    case "noindex-removed":
      return [
        text("Robots "),
        strong(data.robotsFrom ?? "kein Tag"),
        arrow(),
        strong(data.robotsTo ?? "kein Tag"),
      ];
    case "canonical-changed":
      return [
        text("Canonical "),
        strong(path(data.canonicalFrom)),
        arrow(),
        strong(path(data.canonicalTo)),
      ];
    case "robots-blocked":
      return [text("robots.txt verbietet den Abruf dieser Seite")];
    case "robots-allowed":
      return [text("robots.txt erlaubt den Abruf wieder")];
    case "redirect-target-changed":
      return [
        text("Ziel "),
        strong(path(data.targetFrom)),
        arrow(),
        strong(path(data.targetTo)),
      ];
    case "cwv-worse":
    case "cwv-better": {
      const device = data.device === "desktop" ? "Desktop" : "mobil";
      return [
        text(`${data.metric} `),
        strong(formatVital(data.metric, data.valueFrom ?? 0)),
        arrow(),
        strong(formatVital(data.metric, data.valueTo ?? 0)),
        text(
          ` · ${BUCKET_LABELS[data.bucketFrom ?? "good"]} → ${BUCKET_LABELS[data.bucketTo ?? "good"]}, ${device}`,
        ),
      ];
    }
    case "sitemap-unreachable": {
      const since =
        event.count > 1 && data.failingSince
          ? ` · seit ${shortDate(data.failingSince)}, jeder Versuch schlägt fehl`
          : "";
      return [
        text(`${data.errorMessage?.trim() || "Abruf fehlgeschlagen"}${since}`),
      ];
    }
    case "sitemap-recovered":
      return [
        text(
          [
            "Abruf wieder erfolgreich",
            typeof data.total === "number"
              ? `jetzt ${data.total.toLocaleString("de-DE")} URLs`
              : null,
            data.failingSince
              ? `seit ${shortDate(data.failingSince)} nicht erreichbar`
              : null,
          ]
            .filter(Boolean)
            .join(" · "),
        ),
      ];
    case "sitemap-changed": {
      const parts: DetailPart[] = [];
      if (data.added) {
        parts.push(
          strong(`+${data.added.toLocaleString("de-DE")}`),
          text(" neue"),
        );
      }
      if (data.added && data.removed) parts.push(text(" und "));
      if (data.removed) {
        parts.push(
          strong(`−${data.removed.toLocaleString("de-DE")}`),
          text(" entfernte"),
        );
      }
      const urls =
        (data.added ?? 0) + (data.removed ?? 0) === 1 ? "URL" : "URLs";
      parts.push(text(` ${urls}`));
      if (typeof data.total === "number") {
        parts.push(text(` · jetzt ${data.total.toLocaleString("de-DE")} URLs`));
      }
      return parts;
    }
    case "title-changed":
    case "title-removed":
      return [
        strong(`„${data.titleFrom ?? ""}“`),
        arrow(),
        data.titleTo ? strong(`„${data.titleTo}“`) : text("kein Title mehr"),
      ];
    case "response-slower":
    case "response-faster":
      return [
        text("Antwortzeit "),
        strong(formatMs(data.msFrom)),
        arrow(),
        strong(formatMs(data.msTo)),
        text(" · Median der letzten 3 Abrufe gegenüber den 3 davor"),
      ];
    case "redirect-chain-longer":
      return [
        strong(plural(data.chainFrom ?? 0, "Weiterleitung", "Weiterleitungen")),
        arrow(),
        strong(plural(data.chainTo ?? 0, "Weiterleitung", "Weiterleitungen")),
      ];
    case "redirect-loop": {
      if (data.cycle?.length && !data.hopLimit) {
        return data.cycle.flatMap((url, index) =>
          index === 0 ? [strong(path(url))] : [arrow(), strong(path(url))],
        );
      }
      return [
        text(
          data.hopLimit
            ? "Die Kette endet nicht: Abbruch am Limit für Weiterleitungen"
            : data.errorMessage?.trim() ||
                "Die Weiterleitungen führen im Kreis",
        ),
      ];
    }
    case "redirect-loop-resolved":
      return [text("Die Weiterleitungen führen wieder zu einer Seite")];
    case "content-recovered":
      return [
        text("Wörter "),
        strong(formatCount(data.wordsFrom)),
        arrow(),
        strong(formatCount(data.wordsTo)),
        text(` · vorher ${formatCount(data.wordsBefore)}`),
      ];
    case "lighthouse-dropped":
    case "lighthouse-rose": {
      const device = data.device === "desktop" ? "Desktop" : "mobil";
      const metric = data.scoreMetric === "seo" ? "SEO" : "Performance";
      return [
        text(`${metric} `),
        strong(String(data.scoreFrom ?? "—")),
        arrow(),
        strong(String(data.scoreTo ?? "—")),
        text(` Punkte · ${device}`),
      ];
    }
    case "cwv-run-failed": {
      const device = data.device === "desktop" ? "Desktop" : "mobil";
      return [
        text(
          `${data.errorMessage?.trim() || "Messung fehlgeschlagen"} · ${device}`,
        ),
      ];
    }
    case "sitemap-page-conflict":
      return [
        text(
          data.conflict === "Weiterleitung"
            ? "Die Seite leitet weiter, steht aber neu in einer Sitemap"
            : data.conflict === "noindex"
              ? "Die Seite ist auf noindex gesetzt, steht aber neu in einer Sitemap"
              : `Die Seite antwortet mit ${data.conflict ?? "einem Fehler"}, steht aber neu in einer Sitemap`,
        ),
      ];
    case "sitemap-page-removed":
      return [
        text(
          "Die Seite ist erreichbar und indexierbar, steht aber in keiner Sitemap mehr",
        ),
      ];
    case "structured-data-new-issues":
      return [
        strong(String(data.pages ?? event.count)),
        text(
          data.pages === 1 ? " Seite neu betroffen" : " Seiten neu betroffen",
        ),
      ];
    case "audit-new-findings":
      return [
        ...[
          [data.newCritical, "kritisch"],
          [data.newWarning, "Warnungen"],
          [data.newInfo, "Hinweise"],
        ]
          .filter(([count]) => (count as number) > 0)
          .flatMap(([count, name], index) => [
            ...(index > 0 ? [text(", ")] : []),
            strong(String(count)),
            text(` ${name}`),
          ]),
        text(" seit dem Audit davor"),
      ];
    case "content-shortened":
      return [
        text("Wörter "),
        strong(formatCount(data.wordsFrom)),
        arrow(),
        strong(formatCount(data.wordsTo)),
        text(" · Hauptinhalt"),
      ];
    case "content-changed":
      return [
        text("Der Hauptinhalt hat sich geändert"),
        ...(data.wordsFrom !== undefined && data.wordsTo !== undefined
          ? [
              text(" · Wörter "),
              strong(formatCount(data.wordsFrom)),
              arrow(),
              strong(formatCount(data.wordsTo)),
            ]
          : []),
      ];
    case "content-changed-many": {
      const delta = data.wordsDelta ?? 0;
      return [
        text("Gleiche Änderung im Hauptinhalt auf "),
        strong(plural(data.pages ?? event.count, "Seite", "Seiten")),
        text(
          delta === 0
            ? ""
            : ` · je ${signedCount(delta)} ${Math.abs(delta) === 1 ? "Wort" : "Wörter"}`,
        ),
      ];
    }
    case "meta-description-changed":
    case "meta-description-removed":
      return [
        strong(`„${data.metaFrom ?? ""}“`),
        arrow(),
        data.metaTo
          ? strong(`„${data.metaTo}“`)
          : text("keine Description mehr"),
      ];
    case "h1-changed":
    case "h1-removed":
    case "h1-multiple":
      return [
        strong(h1Text(data.h1From)),
        arrow(),
        data.h1To?.length ? strong(h1Text(data.h1To)) : text("keine H1 mehr"),
      ];
    case "images-missing-alt":
      return [
        text("Bilder ohne Alt-Text "),
        strong(formatCount(data.imagesFrom)),
        arrow(),
        strong(formatCount(data.imagesTo)),
      ];
    case "internal-links-dropped":
      return [
        text("Interne Links im Inhalt "),
        strong(formatCount(data.linksFrom)),
        arrow(),
        strong(formatCount(data.linksTo)),
      ];
    case "frame-changed": {
      const parts: DetailPart[] = [
        text("Navigation, Kopf- oder Fußbereich auf "),
        strong(plural(data.pages ?? event.count, "Seite", "Seiten")),
        text(" geändert"),
      ];
      const from = data.frameLinksFrom ?? 0;
      const to = data.frameLinksTo ?? 0;
      if (from !== to) {
        parts.push(
          text(" · interne Links im Rahmen "),
          strong(formatCount(from)),
          arrow(),
          strong(formatCount(to)),
        );
      }
      return parts;
    }
    case "canonical-header-changed":
      return [
        data.canonicalFrom ? strong(path(data.canonicalFrom)) : text("keiner"),
        arrow(),
        data.canonicalTo
          ? strong(path(data.canonicalTo))
          : text("kein Canonical-Header mehr"),
        text(" · HTTP-Header"),
      ];
    case "content-type-changed":
      return [
        strong(data.contentTypeFrom ?? "—"),
        arrow(),
        strong(data.contentTypeTo ?? "—"),
      ];
    case "rendering-changed":
      return [
        strong(RENDERING_LABELS[data.renderingFrom ?? ""] ?? "—"),
        arrow(),
        strong(RENDERING_LABELS[data.renderingTo ?? ""] ?? "—"),
        text(
          data.renderingTo === "dynamic"
            ? " · Inhalte erscheinen erst im Browser"
            : " · Inhalte stehen schon im HTML",
        ),
      ];
    case "page-truncated":
      return [text("Das HTML war beim Abruf zu groß und wurde abgeschnitten")];
    case "page-untruncated":
      return [text("Das HTML wird wieder vollständig gelesen")];
    case "page-grown":
      return [
        text("Antwortgröße "),
        strong(formatBytes(data.bytesFrom)),
        arrow(),
        strong(formatBytes(data.bytesTo)),
      ];
    case "heading-structure-changed":
      return [
        strong(headingOutline(data.headingFrom)),
        arrow(),
        strong(headingOutline(data.headingTo)),
      ];
    case "google-index-lost":
    case "google-index-gained":
    case "google-index-reason-changed":
      return [
        text("Google: "),
        strong(coverageLabel(data.coverageFrom)),
        arrow(),
        strong(coverageLabel(data.coverageTo)),
      ];
    case "google-canonical-changed":
      return [
        text("Google wählt als Canonical "),
        strong(path(data.googleCanonicalFrom)),
        arrow(),
        strong(path(data.googleCanonicalTo)),
      ];
    case "rich-result-issues-new": {
      const issues = data.newIssues ?? [];
      const count = data.issueCount ?? issues.length;
      return [
        strong(plural(count, "neues Problem", "neue Probleme")),
        text(
          issues.length > 0
            ? `: ${issues
                .map(
                  (issue) => `${richResultLabel(issue.type)}, ${issue.message}`,
                )
                .join("; ")}${count > issues.length ? " …" : ""}`
            : "",
        ),
      ];
    }
    case "rich-result-issues-resolved":
      return [
        text("Google meldet keine Probleme mehr bei den strukturierten Daten"),
        ...(data.issueCount
          ? [text(" · vorher "), strong(formatCount(data.issueCount))]
          : []),
      ];
    case "gsc-sitemap-errors":
    case "gsc-sitemap-errors-resolved":
      return [
        text("Fehler laut Search Console "),
        strong(formatCount(data.countFrom)),
        arrow(),
        strong(formatCount(data.countTo)),
      ];
    case "gsc-sitemap-warnings":
      return [
        text("Warnungen laut Search Console "),
        strong(formatCount(data.countFrom)),
        arrow(),
        strong(formatCount(data.countTo)),
      ];
    case "page-discovered":
      return [text("Erstmals erfasst und in die Seitenliste aufgenommen")];
  }
}

export const detailText = (parts: readonly DetailPart[]) =>
  parts.map((part) => part.text).join("");

/** The chip next to a row: how often it happened, when that is news. */
export function eventChip(
  event: OnpageEvent,
): { text: string; hot: boolean } | null {
  if (event.kind === "status-flapping") {
    return { text: `${event.count}× in 24 h`, hot: true };
  }
  if (event.kind === "sitemap-unreachable" && event.count > 1) {
    return { text: `${event.count}×`, hot: true };
  }
  if (event.kind === "cwv-run-failed" && event.count > 1) {
    return { text: `${event.count}×`, hot: true };
  }
  if (event.kind === "content-changed-many" || event.kind === "frame-changed") {
    return { text: plural(event.count, "Seite", "Seiten"), hot: false };
  }
  return null;
}

/** Where the URL of a row leads, or null for a page or sitemap not known. */
export function eventLink(
  event: OnpageEvent,
  projectId: string,
): string | null {
  if (event.kind === "audit-new-findings" && event.data.auditRunCuid) {
    return `/project/${projectId}/onpage/audit/${event.data.auditRunCuid}`;
  }
  if (
    event.kind === "structured-data-new-issues" &&
    event.data.auditRunCuid &&
    event.data.structuredFeature
  ) {
    const check =
      STRUCTURED_DATA_CHECK_IDS[event.data.structuredFeature].errors;
    return `/project/${projectId}/onpage/audit/${event.data.auditRunCuid}?tab=issues&check=${check}`;
  }
  if (event.pageCuid) {
    return projectPagePath(projectId, { id: event.pageCuid, url: event.url });
  }
  if (event.sitemapCuid) {
    return projectSitemapPath(projectId, {
      cuid: event.sitemapCuid,
      url: event.url,
    });
  }
  return null;
}

/** The URL a row names; a row for many pages or a whole audit names none. */
export function eventPath(event: OnpageEvent, domain: string): string {
  if (event.url) return displayProjectRelativeUrl(event.url, domain);
  return event.kind === "audit-new-findings" ||
    event.kind === "structured-data-new-issues"
    ? "Audit öffnen"
    : "Mehrere Seiten";
}

/** "+12 URLs": what a sitemap row can show of a long list, and what is left. */
export function urlListRest(event: OnpageEvent) {
  const shown = (urls: readonly string[] | undefined) => urls?.length ?? 0;
  return {
    added: Math.max((event.data.added ?? 0) - shown(event.data.addedUrls), 0),
    removed: Math.max(
      (event.data.removed ?? 0) - shown(event.data.removedUrls),
      0,
    ),
  };
}

/* ── Days ──────────────────────────────────────────────────────────────── */

export type EventDay = { day: string; heading: string; events: OnpageEvent[] };

/** "Heute, 29. November", "Gestern, 28. November", "27. November" */
export function dayHeading(day: string, now: Date): string {
  const name = dayName.format(new Date(`${day}T12:00:00Z`));
  const today = berlinDay(now);
  if (day === today) return `Heute, ${name}`;
  if (day === berlinDay(new Date(now.getTime() - DAY_MS)))
    return `Gestern, ${name}`;
  return name;
}

/** Events, newest first, in one group per Berlin calendar day. */
export function groupByDay(
  events: readonly OnpageEvent[],
  now: Date,
): EventDay[] {
  const days: EventDay[] = [];
  for (const event of events) {
    const day = berlinDay(event.at);
    const last = days.at(-1);
    if (last && last.day === day) {
      last.events.push(event);
    } else {
      days.push({ day, heading: dayHeading(day, now), events: [event] });
    }
  }
  return days;
}

/* ── Filters ───────────────────────────────────────────────────────────── */

export type EventFilters = {
  severity: "all" | OnpageEventSeverity;
  category: "all" | OnpageEventCategory;
  text: string;
};

export function matchesFilters(
  event: OnpageEvent,
  filters: EventFilters,
  options: { skipSeverity?: boolean } = {},
) {
  if (
    !options.skipSeverity &&
    filters.severity !== "all" &&
    event.severity !== filters.severity
  ) {
    return false;
  }
  if (filters.category !== "all" && event.category !== filters.category) {
    return false;
  }
  const needle = filters.text.trim().toLowerCase();
  return needle === "" || event.url.toLowerCase().includes(needle);
}

/** Severity counts of the events that pass every filter but severity. */
export function severityCounts(
  events: readonly OnpageEvent[],
  filters: EventFilters,
) {
  const counts = { all: 0, err: 0, warn: 0, info: 0 };
  for (const event of events) {
    if (!matchesFilters(event, filters, { skipSeverity: true })) continue;
    counts.all += 1;
    counts[event.severity] += 1;
  }
  return counts;
}

/* ── KPI strip ─────────────────────────────────────────────────────────── */

const MINUS = "−";

/** "+4", "−2", "±0" */
export const signedCount = (delta: number) =>
  delta === 0
    ? "±0"
    : `${delta > 0 ? "+" : MINUS}${Math.abs(delta).toLocaleString("de-DE")}`;

function plural(count: number, one: string, many: string) {
  return `${count.toLocaleString("de-DE")} ${count === 1 ? one : many}`;
}

/** Longer periods are bucketed by week, or the bars would be slivers. */
const WEEKLY_FROM_DAYS = 90;

const BAR_KEYS = ["total", "err", "warn", "info"] as const;

/**
 * Events per day, or per week over 90 days, for the four tiles: the sum of
 * `count`, bucketed by Berlin day like the list. The newest bucket is marked.
 * A truncated answer lacks events, so any bar would understate; then none.
 */
export function eventBars(
  events: readonly OnpageEvent[],
  options: { days: number; now: Date; truncated: boolean },
): Partial<Record<(typeof BAR_KEYS)[number], NonNullable<SectionKpi["bars"]>>> {
  if (options.truncated) return {};

  const weekly = options.days >= WEEKLY_FROM_DAYS;
  const bucketOf = (day: string) => (weekly ? weekStartIso(day) : day);
  const today = berlinDay(options.now);

  /* Every bucket of the period, empty ones included. */
  const keys: string[] = [];
  for (let offset = options.days - 1; offset >= 0; offset -= 1) {
    const key = bucketOf(shiftIsoDay(today, -offset));
    if (keys.at(-1) !== key) keys.push(key);
  }

  const sums = new Map(
    BAR_KEYS.map((key) => [key, new Map(keys.map((day) => [day, 0]))]),
  );
  for (const event of events) {
    const bucket = bucketOf(berlinDay(event.at));
    for (const key of ["total", event.severity] as const) {
      const sum = sums.get(key)!;
      if (sum.has(bucket)) sum.set(bucket, sum.get(bucket)! + event.count);
    }
  }

  const label = (key: string) =>
    weekly ? `Woche ab ${formatShortDay(key)}` : formatShortDay(key);
  const bars: ReturnType<typeof eventBars> = {};
  for (const key of BAR_KEYS) {
    const sum = sums.get(key)!;
    if (![...sum.values()].some((value) => value > 0)) continue;
    bars[key] = keys.map((day, index) => ({
      value: sum.get(day)!,
      current: index === keys.length - 1,
      label: `${label(day)}: ${sum.get(day)!.toLocaleString("de-DE")}`,
    }));
  }
  return bars;
}

export function eventKpis(
  counts: OnpageEventCounts,
  previous: OnpageEventCounts,
  days: number,
  bars: ReturnType<typeof eventBars> = {},
): SectionKpi[] {
  const against = `gegenüber den ${days} Tagen davor`;
  /* More errors and warnings are worse; more notes are neither. */
  const delta = (now: number, before: number) =>
    ({
      change: `${signedCount(now - before)} ${against}`,
      tone: now === before ? "neutral" : now > before ? "worse" : "better",
    }) as const;

  const kpis: SectionKpi[] = [
    {
      key: "total",
      label: `Ereignisse, ${days} Tage`,
      value: counts.total.toLocaleString("de-DE"),
      change: null,
      tone: "neutral",
      note: `auf ${plural(counts.pages, "Seite", "Seiten")} und ${plural(counts.sitemaps, "Sitemap", "Sitemaps")}`,
    },
    {
      key: "err",
      label: "Fehler",
      value: counts.err.toLocaleString("de-DE"),
      ...delta(counts.err, previous.err),
    },
    {
      key: "warn",
      label: "Warnungen",
      value: counts.warn.toLocaleString("de-DE"),
      ...delta(counts.warn, previous.warn),
    },
    {
      key: "info",
      label: "Hinweise",
      value: counts.info.toLocaleString("de-DE"),
      change: null,
      tone: "neutral",
      note: `davon ${plural(counts.recoveries, "Erholung", "Erholungen")}`,
    },
  ];

  return kpis.map((kpi) => {
    const own = bars[kpi.key as keyof typeof bars];
    return own ? { ...kpi, bars: own } : kpi;
  });
}

/* ── Export ────────────────────────────────────────────────────────────── */

/** The filtered events as CSV: one row per event, as read on the page. */
export function eventsCsv(
  events: readonly OnpageEvent[],
  domain: string,
): string {
  const columns: ExportColumn<OnpageEvent>[] = [
    {
      key: "at",
      headerKey: "Zeitpunkt",
      type: "datetime",
      value: (event) => new Date(event.at),
    },
    {
      key: "severity",
      headerKey: "Schwere",
      type: "text",
      value: (event) => SEVERITY_LABELS[event.severity],
    },
    {
      key: "category",
      headerKey: "Art",
      type: "text",
      value: (event) => CATEGORY_LABELS[event.category],
    },
    {
      key: "label",
      headerKey: "Ereignis",
      type: "text",
      value: eventLabel,
    },
    { key: "url", headerKey: "URL", type: "url", value: (event) => event.url },
    {
      key: "detail",
      headerKey: "Änderung",
      type: "text",
      value: (event) => detailText(eventDetail(event, domain)),
    },
    {
      key: "count",
      headerKey: "Anzahl",
      type: "integer",
      value: (event) => event.count,
    },
    {
      key: "recovery",
      headerKey: "Erholung",
      type: "text",
      value: (event) => (event.recovery ? "ja" : "nein"),
    },
  ];

  return serializeCsv(columns, [...events], (header) => header);
}
