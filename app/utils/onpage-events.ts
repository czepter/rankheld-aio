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
  OnpageEventSeverity,
} from "~~/shared/types/onpage-events";

import { weekStartIso } from "~~/shared/utils/competitor-board";
import type { Translate } from "~~/shared/utils/messages";

import { coverageLabel, richResultLabel } from "./google-index";
import { shiftIsoDay } from "./iso-day";
import { displayProjectRelativeUrl } from "./prototype-format";
import { formatShortDay } from "./rh-chart";
import type { SectionKpi } from "./section-state";
import { projectPagePath } from "./project-page-paths";
import { STRUCTURED_DATA_CHECK_IDS } from "~~/shared/types/structured-data";
import { projectSitemapPath } from "~~/shared/utils/project-sitemap-paths";

const TIME_ZONE = "Europe/Berlin";
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/* ── Words ─────────────────────────────────────────────────────────────── */

/* The server names two states in German, as it always has: "Fehler" for a
   check that got no answer and "Weiterleitung" for a page in a sitemap that
   redirects. They are read here and worded in the page's language. */
const SERVER_NO_RESPONSE = "Fehler";
const SERVER_REDIRECT = "Weiterleitung";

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

export const categoryLabel = (category: OnpageEventCategory, t: Translate) =>
  t(`onpageEvents.category.${category}`);

export const severityLabel = (severity: OnpageEventSeverity, t: Translate) =>
  t(`onpageEvents.severity.${severity}`);

/** "3 Seiten", "1 Sitemap": a count and its noun, as the language forms it. */
const counted = (
  t: Translate,
  noun: "page" | "sitemap" | "finding" | "redirect" | "problem" | "recovery",
  value: number,
) =>
  t(`onpageEvents.count.${noun}`, { n: value.toLocaleString("de-DE") }, value);

/** The label of a row. */
export function eventLabel(event: OnpageEvent, t: Translate): string {
  if (event.kind === "cwv-worse" || event.kind === "cwv-better") {
    return t(
      `onpageEvents.kind.${event.kind === "cwv-worse" ? "cwvWorse" : "cwvBetter"}`,
      { metric: event.data.metric },
    );
  }
  if (event.kind === "audit-new-findings") {
    return t("onpageEvents.kind.auditNewFindings", {
      finding: counted(t, "finding", event.count),
    });
  }
  if (event.kind === "structured-data-new-issues") {
    const group = event.data.structuredFeature;
    return t("onpageEvents.kind.structuredDataNewIssues", {
      name: group
        ? t(`onpageEvents.structuredData.${group}`)
        : t("onpageEvents.category.structured-data"),
    });
  }
  if (event.kind === "sitemap-page-conflict") {
    return t("onpageEvents.kind.sitemapPageConflict", {
      conflict: conflictWord(event.data.conflict, t),
    });
  }
  return t(`onpageEvents.kind.${event.kind}`);
}

/** What a page in a sitemap is, named from the server's word for it. */
function conflictWord(conflict: string | undefined, t: Translate) {
  if (conflict === SERVER_REDIRECT) return t("onpageEvents.conflict.redirect");
  if (conflict === "noindex") return t("onpageEvents.conflict.noindex");
  return conflict ?? t("onpageEvents.conflict.unusual");
}

/* ── Numbers and times ─────────────────────────────────────────────────── */

const decimal = (value: number, digits: number) =>
  value.toLocaleString("de-DE", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

const bucketLabel = (bucket: CwvBucket, t: Translate) =>
  t(`onpageEvents.detail.bucket.${bucket}`);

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

/** "5 hours", "a day": how long, worded to follow "for" or "seit". */
export function formatDuration(
  fromIso: string,
  toIso: string,
  t: Translate,
): string | null {
  const span = Date.parse(toIso) - Date.parse(fromIso);
  if (!Number.isFinite(span) || span <= 0) return null;
  if (span < HOUR_MS) return t("onpageEvents.duration.underHour");
  if (span < DAY_MS) {
    const hours = Math.round(span / HOUR_MS);
    return hours === 1
      ? t("onpageEvents.duration.hour")
      : t("onpageEvents.duration.hours", { n: hours });
  }
  const days = Math.round(span / DAY_MS);
  return days === 1
    ? t("onpageEvents.duration.day")
    : t("onpageEvents.duration.days", { n: days });
}

/* ── Rows ──────────────────────────────────────────────────────────────── */

export type DetailPart =
  | { kind: "text"; text: string }
  | { kind: "strong"; text: string }
  | { kind: "arrow"; text: string };

const text = (value: string): DetailPart => ({ kind: "text", text: value });
const strong = (value: string): DetailPart => ({ kind: "strong", text: value });
const arrow = (value = "→"): DetailPart => ({ kind: "arrow", text: value });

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

/** The words of one detail line: `onpageEvents.detail.<key>`. */
const word = (t: Translate, key: string, named?: Record<string, unknown>) =>
  t(`onpageEvents.detail.${key}`, named);

/** A value between quotation marks, as the language sets them. */
const quoted = (t: Translate, value: string) =>
  t("onpageEvents.quote", { text: value });

/** The statuses of a check: a code, or the server's word for no answer. */
const statusText = (state: string | undefined, t: Translate) =>
  state === SERVER_NO_RESPONSE ? t("onpageEvents.noResponse") : (state ?? "—");

/** "1223" as "H1 H2 H2 H3". */
const headingOutline = (value: string | undefined, t: Translate) =>
  value
    ? [...value].map((level) => `H${level}`).join(" ")
    : word(t, "noHeadings");

const h1Text = (value: readonly string[] | undefined, t: Translate) =>
  value?.length ? value.map((entry) => quoted(t, entry)).join(", ") : "—";

const deviceName = (device: "mobile" | "desktop" | undefined, t: Translate) =>
  word(t, device === "desktop" ? "desktop" : "mobile");

/** A rendering mode of the project's pages; a dash when none is named. */
const renderingLabel = (mode: string | undefined, t: Translate) =>
  mode === "static" || mode === "dynamic" || mode === "auto"
    ? word(t, `rendering.${mode}`)
    : "—";

/** A sentence with a count of pages in bold: the message holds `{pages}`. */
const MARK = "\u0001";
function aroundPages(t: Translate, key: string, pages: string): DetailPart[] {
  const [before = "", after = ""] = word(t, key, { pages: MARK }).split(MARK);
  return [
    ...(before ? [text(before)] : []),
    strong(pages),
    ...(after ? [text(after)] : []),
  ];
}

/** The second line of a row, split so the values can be set apart. */
export function eventDetail(
  event: OnpageEvent,
  domain: string,
  t: Translate,
): DetailPart[] {
  const { data } = event;
  const path = (url: string | undefined) =>
    url ? displayProjectRelativeUrl(url, domain) : "—";
  const status = (state: string | undefined) => statusText(state, t);
  const pages = (value: number) => counted(t, "page", value);

  switch (event.kind) {
    case "status-changed":
      return [
        text("HTTP "),
        strong(status(data.statusFrom)),
        arrow(),
        strong(status(data.statusTo)),
      ];
    case "status-flapping":
      return [
        text("HTTP "),
        strong(status(data.statusFrom)),
        arrow("↔"),
        strong(status(data.statusTo)),
        text(
          ` · ${word(t, "flapping", { state: status(data.statusLast), time: eventTime(event.at) })}`,
        ),
      ];
    case "recovered": {
      const down = data.downSince
        ? formatDuration(data.downSince, event.at, t)
        : null;
      return [
        text("HTTP "),
        strong(status(data.statusFrom)),
        arrow(),
        strong(status(data.statusTo)),
        ...(down ? [text(` · ${word(t, "downFor", { duration: down })}`)] : []),
      ];
    }
    case "noindex-set":
    case "noindex-removed":
      return [
        text(`${word(t, "robots")} `),
        strong(data.robotsFrom ?? word(t, "noTag")),
        arrow(),
        strong(data.robotsTo ?? word(t, "noTag")),
      ];
    case "canonical-changed":
      return [
        text("Canonical "),
        strong(path(data.canonicalFrom)),
        arrow(),
        strong(path(data.canonicalTo)),
      ];
    case "robots-blocked":
      return [text(word(t, "robotsBlocked"))];
    case "robots-allowed":
      return [text(word(t, "robotsAllowed"))];
    case "redirect-target-changed":
      return [
        text(`${word(t, "target")} `),
        strong(path(data.targetFrom)),
        arrow(),
        strong(path(data.targetTo)),
      ];
    case "cwv-worse":
    case "cwv-better":
      return [
        text(`${data.metric} `),
        strong(formatVital(data.metric, data.valueFrom ?? 0)),
        arrow(),
        strong(formatVital(data.metric, data.valueTo ?? 0)),
        text(
          ` · ${bucketLabel(data.bucketFrom ?? "good", t)} → ${bucketLabel(data.bucketTo ?? "good", t)}, ${deviceName(data.device, t)}`,
        ),
      ];
    case "sitemap-unreachable": {
      const since =
        event.count > 1 && data.failingSince
          ? ` · ${word(t, "failingSince", { date: shortDate(data.failingSince) })}`
          : "";
      return [
        text(`${data.errorMessage?.trim() || word(t, "fetchFailed")}${since}`),
      ];
    }
    case "sitemap-recovered":
      return [
        text(
          [
            word(t, "fetchOk"),
            typeof data.total === "number"
              ? word(t, "nowUrls", { n: data.total.toLocaleString("de-DE") })
              : null,
            data.failingSince
              ? word(t, "unreachableSince", {
                  date: shortDate(data.failingSince),
                })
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
          text(` ${word(t, "newUrls")}`),
        );
      }
      if (data.added && data.removed) parts.push(text(` ${word(t, "and")} `));
      if (data.removed) {
        parts.push(
          strong(`−${data.removed.toLocaleString("de-DE")}`),
          text(` ${word(t, "removedUrls")}`),
        );
      }
      parts.push(
        text(
          ` ${t("onpageEvents.detail.url", {}, (data.added ?? 0) + (data.removed ?? 0))}`,
        ),
      );
      if (typeof data.total === "number") {
        parts.push(
          text(
            ` · ${word(t, "nowUrls", { n: data.total.toLocaleString("de-DE") })}`,
          ),
        );
      }
      return parts;
    }
    case "title-changed":
    case "title-removed":
      return [
        strong(quoted(t, data.titleFrom ?? "")),
        arrow(),
        data.titleTo
          ? strong(quoted(t, data.titleTo))
          : text(word(t, "noTitle")),
      ];
    case "response-slower":
    case "response-faster":
      return [
        text(`${word(t, "responseTime")} `),
        strong(formatMs(data.msFrom)),
        arrow(),
        strong(formatMs(data.msTo)),
        text(` · ${word(t, "responseBasis")}`),
      ];
    case "redirect-chain-longer":
      return [
        strong(counted(t, "redirect", data.chainFrom ?? 0)),
        arrow(),
        strong(counted(t, "redirect", data.chainTo ?? 0)),
      ];
    case "redirect-loop": {
      if (data.cycle?.length && !data.hopLimit) {
        return data.cycle.flatMap((url, index) =>
          index === 0 ? [strong(path(url))] : [arrow(), strong(path(url))],
        );
      }
      return [
        text(
          // Never the stored message: old rows hold free text.
          data.hopLimit ? word(t, "loopHopLimit") : word(t, "loopCircle"),
        ),
      ];
    }
    case "redirect-loop-resolved":
      return [text(word(t, "loopResolved"))];
    case "content-recovered":
      return [
        text(`${word(t, "words")} `),
        strong(formatCount(data.wordsFrom)),
        arrow(),
        strong(formatCount(data.wordsTo)),
        text(` · ${word(t, "before")} ${formatCount(data.wordsBefore)}`),
      ];
    case "lighthouse-dropped":
    case "lighthouse-rose": {
      const metric = word(
        t,
        data.scoreMetric === "seo" ? "scoreSeo" : "scorePerformance",
      );
      return [
        text(`${metric} `),
        strong(String(data.scoreFrom ?? "—")),
        arrow(),
        strong(String(data.scoreTo ?? "—")),
        text(` ${word(t, "points")} · ${deviceName(data.device, t)}`),
      ];
    }
    case "cwv-run-failed":
      return [
        text(
          `${data.errorMessage?.trim() || word(t, "measurementFailed")} · ${deviceName(data.device, t)}`,
        ),
      ];
    case "sitemap-page-conflict":
      return [
        text(
          data.conflict === SERVER_REDIRECT
            ? word(t, "conflictRedirect")
            : data.conflict === "noindex"
              ? word(t, "conflictNoindex")
              : word(t, "conflictStatus", {
                  status: data.conflict ?? word(t, "conflictError"),
                }),
        ),
      ];
    case "sitemap-page-removed":
      return [text(word(t, "sitemapPageRemoved"))];
    case "structured-data-new-issues":
      return [
        strong(String(data.pages ?? event.count)),
        text(
          ` ${t("onpageEvents.detail.pagesAffected", {}, data.pages === 1 ? 1 : 2)}`,
        ),
      ];
    case "audit-new-findings": {
      const counts: Array<[number | undefined, string]> = [
        [data.newCritical, "auditCritical"],
        [data.newWarning, "auditWarnings"],
        [data.newInfo, "auditNotices"],
      ];
      return [
        ...counts
          .filter(([count]) => (count ?? 0) > 0)
          .flatMap(([count, name], index) => [
            ...(index > 0 ? [text(", ")] : []),
            strong(String(count)),
            text(` ${word(t, name)}`),
          ]),
        text(` ${word(t, "sinceAudit")}`),
      ];
    }
    case "content-shortened":
      return [
        text(`${word(t, "words")} `),
        strong(formatCount(data.wordsFrom)),
        arrow(),
        strong(formatCount(data.wordsTo)),
        text(` · ${word(t, "mainContent")}`),
      ];
    case "content-changed":
      return [
        text(word(t, "contentChanged")),
        ...(data.wordsFrom !== undefined && data.wordsTo !== undefined
          ? [
              text(` · ${word(t, "words")} `),
              strong(formatCount(data.wordsFrom)),
              arrow(),
              strong(formatCount(data.wordsTo)),
            ]
          : []),
      ];
    case "content-changed-many": {
      const delta = data.wordsDelta ?? 0;
      return [
        ...aroundPages(t, "sameChange", pages(data.pages ?? event.count)),
        text(
          delta === 0
            ? ""
            : ` · ${t("onpageEvents.detail.perPage", { delta: signedCount(delta) }, Math.abs(delta))}`,
        ),
      ];
    }
    case "meta-description-changed":
    case "meta-description-removed":
      return [
        strong(quoted(t, data.metaFrom ?? "")),
        arrow(),
        data.metaTo
          ? strong(quoted(t, data.metaTo))
          : text(word(t, "noDescription")),
      ];
    case "h1-changed":
    case "h1-removed":
    case "h1-multiple":
      return [
        strong(h1Text(data.h1From, t)),
        arrow(),
        data.h1To?.length
          ? strong(h1Text(data.h1To, t))
          : text(word(t, "noH1")),
      ];
    case "images-missing-alt":
      return [
        text(`${word(t, "imagesWithoutAlt")} `),
        strong(formatCount(data.imagesFrom)),
        arrow(),
        strong(formatCount(data.imagesTo)),
      ];
    case "internal-links-dropped":
      return [
        text(`${word(t, "internalLinks")} `),
        strong(formatCount(data.linksFrom)),
        arrow(),
        strong(formatCount(data.linksTo)),
      ];
    case "frame-changed": {
      const parts = aroundPages(
        t,
        "frameChanged",
        pages(data.pages ?? event.count),
      );
      const from = data.frameLinksFrom ?? 0;
      const to = data.frameLinksTo ?? 0;
      if (from !== to) {
        parts.push(
          text(` · ${word(t, "frameLinks")} `),
          strong(formatCount(from)),
          arrow(),
          strong(formatCount(to)),
        );
      }
      return parts;
    }
    case "canonical-header-changed":
      return [
        data.canonicalFrom
          ? strong(path(data.canonicalFrom))
          : text(word(t, "none")),
        arrow(),
        data.canonicalTo
          ? strong(path(data.canonicalTo))
          : text(word(t, "noCanonicalHeader")),
        text(` · ${word(t, "httpHeader")}`),
      ];
    case "content-type-changed":
      return [
        strong(data.contentTypeFrom ?? "—"),
        arrow(),
        strong(data.contentTypeTo ?? "—"),
      ];
    case "rendering-changed":
      return [
        strong(renderingLabel(data.renderingFrom, t)),
        arrow(),
        strong(renderingLabel(data.renderingTo, t)),
        text(
          ` · ${word(t, data.renderingTo === "dynamic" ? "inBrowser" : "inHtml")}`,
        ),
      ];
    case "page-truncated":
      return [text(word(t, "truncated"))];
    case "page-untruncated":
      return [text(word(t, "untruncated"))];
    case "page-grown":
      return [
        text(`${word(t, "responseSize")} `),
        strong(formatBytes(data.bytesFrom)),
        arrow(),
        strong(formatBytes(data.bytesTo)),
      ];
    case "heading-structure-changed":
      return [
        strong(headingOutline(data.headingFrom, t)),
        arrow(),
        strong(headingOutline(data.headingTo, t)),
      ];
    case "google-index-lost":
    case "google-index-gained":
    case "google-index-reason-changed":
      return [
        text("Google: "),
        strong(coverageLabel(data.coverageFrom, t)),
        arrow(),
        strong(coverageLabel(data.coverageTo, t)),
      ];
    case "google-canonical-changed":
      return [
        text(`${word(t, "googleCanonical")} `),
        strong(path(data.googleCanonicalFrom)),
        arrow(),
        strong(path(data.googleCanonicalTo)),
      ];
    case "rich-result-issues-new": {
      const issues = data.newIssues ?? [];
      const count = data.issueCount ?? issues.length;
      return [
        strong(counted(t, "problem", count)),
        text(
          issues.length > 0
            ? `: ${issues
                .map(
                  (issue) =>
                    `${richResultLabel(issue.type, t)}, ${issue.message}`,
                )
                .join("; ")}${count > issues.length ? " …" : ""}`
            : "",
        ),
      ];
    }
    case "rich-result-issues-resolved":
      return [
        text(word(t, "issuesResolved")),
        ...(data.issueCount
          ? [
              text(` · ${word(t, "before")} `),
              strong(formatCount(data.issueCount)),
            ]
          : []),
      ];
    case "gsc-sitemap-errors":
    case "gsc-sitemap-errors-resolved":
      return [
        text(`${word(t, "gscErrors")} `),
        strong(formatCount(data.countFrom)),
        arrow(),
        strong(formatCount(data.countTo)),
      ];
    case "gsc-sitemap-warnings":
      return [
        text(`${word(t, "gscWarnings")} `),
        strong(formatCount(data.countFrom)),
        arrow(),
        strong(formatCount(data.countTo)),
      ];
    case "page-discovered":
      return [text(word(t, "discovered"))];
  }
}

export const detailText = (parts: readonly DetailPart[]) =>
  parts.map((part) => part.text).join("");

/** The chip next to a row: how often it happened, when that is news. */
export function eventChip(
  event: OnpageEvent,
  t: Translate,
): { text: string; hot: boolean } | null {
  if (event.kind === "status-flapping") {
    return {
      text: t("onpageEvents.chip.perDay", { n: event.count }),
      hot: true,
    };
  }
  if (event.kind === "sitemap-unreachable" && event.count > 1) {
    return { text: `${event.count}×`, hot: true };
  }
  if (event.kind === "cwv-run-failed" && event.count > 1) {
    return { text: `${event.count}×`, hot: true };
  }
  if (event.kind === "content-changed-many" || event.kind === "frame-changed") {
    return { text: counted(t, "page", event.count), hot: false };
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
export function eventPath(
  event: OnpageEvent,
  domain: string,
  t: Translate,
): string {
  if (event.url) return displayProjectRelativeUrl(event.url, domain);
  return event.kind === "audit-new-findings" ||
    event.kind === "structured-data-new-issues"
    ? t("onpageEvents.path.audit")
    : t("onpageEvents.path.several");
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
export function dayHeading(day: string, now: Date, t: Translate): string {
  const date = dayName.format(new Date(`${day}T12:00:00Z`));
  const today = berlinDay(now);
  if (day === today) return t("onpageEvents.today", { date });
  if (day === berlinDay(new Date(now.getTime() - DAY_MS)))
    return t("onpageEvents.yesterday", { date });
  return date;
}

/** Events, newest first, in one group per Berlin calendar day. */
export function groupByDay(
  events: readonly OnpageEvent[],
  now: Date,
  t: Translate,
): EventDay[] {
  const days: EventDay[] = [];
  for (const event of events) {
    const day = berlinDay(event.at);
    const last = days.at(-1);
    if (last && last.day === day) {
      last.events.push(event);
    } else {
      days.push({ day, heading: dayHeading(day, now, t), events: [event] });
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
  t: Translate,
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
    weekly
      ? t("onpageEvents.kpi.weekFrom", { date: formatShortDay(key) })
      : formatShortDay(key);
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
  t: Translate,
  bars: ReturnType<typeof eventBars> = {},
): SectionKpi[] {
  const against = t("onpageEvents.kpi.against", { days });
  /* More errors and warnings are worse; more notes are neither. */
  const delta = (now: number, before: number) =>
    ({
      change: `${signedCount(now - before)} ${against}`,
      tone: now === before ? "neutral" : now > before ? "worse" : "better",
    }) as const;

  const kpis: SectionKpi[] = [
    {
      key: "total",
      label: t("onpageEvents.kpi.total", { days }),
      value: counts.total.toLocaleString("de-DE"),
      change: null,
      tone: "neutral",
      note: t("onpageEvents.kpi.totalNote", {
        pages: counted(t, "page", counts.pages),
        sitemaps: counted(t, "sitemap", counts.sitemaps),
      }),
    },
    {
      key: "err",
      label: t("onpageEvents.kpi.err"),
      value: counts.err.toLocaleString("de-DE"),
      ...delta(counts.err, previous.err),
    },
    {
      key: "warn",
      label: t("onpageEvents.kpi.warn"),
      value: counts.warn.toLocaleString("de-DE"),
      ...delta(counts.warn, previous.warn),
    },
    {
      key: "info",
      label: t("onpageEvents.kpi.info"),
      value: counts.info.toLocaleString("de-DE"),
      change: null,
      tone: "neutral",
      note: t("onpageEvents.kpi.infoNote", {
        recoveries: counted(t, "recovery", counts.recoveries),
      }),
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
  t: Translate,
): string {
  const columns: ExportColumn<OnpageEvent>[] = [
    {
      key: "at",
      headerKey: "at",
      type: "datetime",
      value: (event) => new Date(event.at),
    },
    {
      key: "severity",
      headerKey: "severity",
      type: "text",
      value: (event) => severityLabel(event.severity, t),
    },
    {
      key: "category",
      headerKey: "category",
      type: "text",
      value: (event) => categoryLabel(event.category, t),
    },
    {
      key: "label",
      headerKey: "label",
      type: "text",
      value: (event) => eventLabel(event, t),
    },
    { key: "url", headerKey: "url", type: "url", value: (event) => event.url },
    {
      key: "detail",
      headerKey: "detail",
      type: "text",
      value: (event) => detailText(eventDetail(event, domain, t)),
    },
    {
      key: "count",
      headerKey: "count",
      type: "integer",
      value: (event) => event.count,
    },
    {
      key: "recovery",
      headerKey: "recovery",
      type: "text",
      value: (event) => t(`onpageEvents.csv.${event.recovery ? "yes" : "no"}`),
    },
  ];

  return serializeCsv(columns, [...events], (key) =>
    t(`onpageEvents.csv.${key}`),
  );
}
