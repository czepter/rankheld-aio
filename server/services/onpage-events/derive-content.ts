import type {
  CheckCountRow,
  ContentReading,
  ContentRecoveryRow,
  PageIdentityRow,
  SignalTransitionRow,
} from "#server/repositories/page.repo";
import type { RenderingEventRow } from "#server/repositories/project-rendering-event.repo";
import type {
  OnpageEvent,
  OnpageEventData,
  OnpageEventKind,
} from "~~/shared/types/onpage-events";
import { ONPAGE_EVENT_THRESHOLDS as LIMITS } from "~~/shared/utils/onpage-event-thresholds";

import { base } from "./derive-pages";

/**
 * Content events. Each compares a check with the one before it, and only the
 * values that both checks read: a null is "not read" and says nothing. Values
 * taken from the main content are only compared between rows of the same
 * extraction version, so a change in how the content is read never shows up
 * as a change of the page.
 *
 * What the site shares (navigation, footer, sidebars) is not content. A change
 * of it is news only when it reaches many pages, and then it is one row.
 */

const isOk = (code: number | null) =>
  code !== null && code >= 200 && code < 300;

const sameVersion = (now: ContentReading, was: ContentReading) =>
  now.extractionVersion !== null &&
  now.extractionVersion === was.extractionVersion;

const bothRead = <T>(a: T | null, b: T | null): a is T =>
  a !== null && b !== null;

/** Words of the main content, or of the whole page for rows that predate it. */
function wordsOf(
  now: ContentReading,
  was: ContentReading,
): { from: number; to: number } | null {
  if (
    sameVersion(now, was) &&
    now.mainWordCount !== null &&
    was.mainWordCount !== null
  ) {
    return { from: was.mainWordCount, to: now.mainWordCount };
  }
  // Both rows from before the main content was read: the old count is all
  // there is. An old row is never set against a new one.
  if (
    now.extractionVersion === null &&
    was.extractionVersion === null &&
    now.wordCount !== null &&
    was.wordCount !== null
  ) {
    return { from: was.wordCount, to: now.wordCount };
  }
  return null;
}

/** Events that already name what changed in the content. */
const MORE_SPECIFIC: readonly OnpageEventKind[] = [
  "content-shortened",
  "h1-changed",
  "h1-removed",
  "h1-multiple",
  "meta-description-changed",
  "meta-description-removed",
];

/** "text/html; charset=utf-8" and "text/html" are the same type. */
const mediaType = (value: string) =>
  (value.split(";")[0] ?? "").trim().toLowerCase();

/** Texts as compared: trimmed, empty ones dropped. */
const h1s = (value: readonly string[]) =>
  value.map((text) => text.trim()).filter(Boolean);

/* ── Many pages at once ────────────────────────────────────────────────── */

type Change = { pageId: number; capturedMs: number };

/** Changes in consecutive windows of `siteWideWindowMs`, from the first change. */
function windows<T extends Change>(changes: readonly T[]): T[][] {
  const sorted = [...changes].sort((a, b) => a.capturedMs - b.capturedMs);
  const out: T[][] = [];
  let current: T[] = [];
  for (const change of sorted) {
    const start = current[0];
    if (
      start &&
      change.capturedMs - start.capturedMs >= LIMITS.siteWideWindowMs
    ) {
      out.push(current);
      current = [];
    }
    current.push(change);
  }
  if (current.length > 0) out.push(current);
  return out;
}

function checkedBetween(
  counts: readonly CheckCountRow[],
  fromMs: number,
  toMs: number,
  field: "contentPages" | "framePages",
): number {
  const hour = 3_600_000;
  const from = Math.floor(fromMs / hour) * hour;
  return counts
    .filter((row) => row.hourMs >= from && row.hourMs <= toMs)
    .reduce((total, row) => total + row[field], 0);
}

/** Enough pages, and enough of those checked in the same window. */
function widespread(pages: number, checked: number): boolean {
  return (
    pages >= LIMITS.siteWideMinPages && pages >= checked * LIMITS.siteWideShare
  );
}

const projectEvent = (
  kind: OnpageEventKind,
  severity: OnpageEvent["severity"],
  atMs: number,
  count: number,
  data: OnpageEventData,
  discriminator = "",
): OnpageEvent => ({
  id: `${kind}:site:${atMs}${discriminator}`,
  kind,
  category: "content",
  severity,
  recovery: false,
  at: new Date(atMs).toISOString(),
  count,
  pageCuid: null,
  sitemapCuid: null,
  url: "",
  data,
});

/* ── Derivation ────────────────────────────────────────────────────────── */

type ContentChange = Change & {
  page: PageIdentityRow;
  event: OnpageEvent;
  delta: number | null;
};

type FrameChange = Change & { linksFrom: number; linksTo: number };

export function deriveContentEvents(
  rows: readonly SignalTransitionRow[],
  pages: ReadonlyMap<number, PageIdentityRow>,
  checkCounts: readonly CheckCountRow[],
): OnpageEvent[] {
  const events: OnpageEvent[] = [];
  const contentChanges: ContentChange[] = [];
  const frameChanges: FrameChange[] = [];

  for (const row of rows) {
    const page = pages.get(row.pageId);
    if (!page) continue;
    // An error page has a markup of its own; it says nothing about the page.
    if (!isOk(row.statusCode) || !isOk(row.prevStatusCode)) continue;

    const now = row.content;
    const was = row.prevContent;
    const at = row.capturedMs;
    const specific: OnpageEvent[] = [];
    const push = (
      kind: OnpageEventKind,
      severity: OnpageEvent["severity"],
      data: OnpageEventData,
    ) => specific.push(base(page, kind, "content", severity, at, data));

    if (bothRead(now.metaDescription, was.metaDescription)) {
      const from = was.metaDescription!.trim();
      const to = now.metaDescription!.trim();
      if (from !== to) {
        const removed = from !== "" && to === "";
        push(
          removed ? "meta-description-removed" : "meta-description-changed",
          removed ? "warn" : "info",
          { metaFrom: from, metaTo: to },
        );
      }
    }

    if (bothRead(now.h1Texts, was.h1Texts)) {
      const from = h1s(was.h1Texts!);
      const to = h1s(now.h1Texts!);
      const data = { h1From: from, h1To: to };
      if (from.length > 0 && to.length === 0) {
        push("h1-removed", "warn", data);
      } else if (from.length <= 1 && to.length >= 2) {
        push("h1-multiple", "info", data);
      } else if (from.join("\n") !== to.join("\n")) {
        push("h1-changed", "info", data);
      }
    }

    const titleChanged =
      bothRead(now.title, was.title) && now.title!.trim() !== was.title!.trim();

    const words = wordsOf(now, was);
    const shortened =
      words !== null &&
      words.from >= LIMITS.contentDropMinWords &&
      words.to <= words.from * (1 - LIMITS.contentDropShare);
    if (shortened) {
      push("content-shortened", "warn", {
        wordsFrom: words.from,
        wordsTo: words.to,
      });
    }

    if (
      bothRead(now.imagesMissingAlt, was.imagesMissingAlt) &&
      now.imagesMissingAlt! - was.imagesMissingAlt! >=
        LIMITS.imagesMissingAltRise
    ) {
      push("images-missing-alt", "info", {
        imagesFrom: was.imagesMissingAlt!,
        imagesTo: now.imagesMissingAlt!,
      });
    }

    if (
      sameVersion(now, was) &&
      bothRead(now.contentInternalLinkCount, was.contentInternalLinkCount)
    ) {
      const from = was.contentInternalLinkCount!;
      const to = now.contentInternalLinkCount!;
      if (
        from >= LIMITS.linksDropMinLinks &&
        to <= from * (1 - LIMITS.linksDropShare)
      ) {
        push("internal-links-dropped", "warn", {
          linksFrom: from,
          linksTo: to,
        });
      }
    }

    /* Signals of the response and of the document as a whole. They are not
       bound to the extraction version. */
    if (bothRead(now.canonicalHeader, was.canonicalHeader)) {
      const from = was.canonicalHeader!.trim();
      const to = now.canonicalHeader!.trim();
      if (from !== to) {
        events.push(
          base(page, "canonical-header-changed", "indexing", "warn", at, {
            canonicalFrom: from,
            canonicalTo: to,
          }),
        );
      }
    }

    if (bothRead(now.contentType, was.contentType)) {
      const from = mediaType(was.contentType!);
      const to = mediaType(now.contentType!);
      if (from !== to) {
        events.push(
          base(page, "content-type-changed", "reachability", "warn", at, {
            contentTypeFrom: from,
            contentTypeTo: to,
          }),
        );
      }
    }

    if (bothRead(now.htmlTruncated, was.htmlTruncated)) {
      if (now.htmlTruncated !== was.htmlTruncated) {
        events.push(
          base(
            page,
            now.htmlTruncated ? "page-truncated" : "page-untruncated",
            "content",
            now.htmlTruncated ? "warn" : "info",
            at,
            {},
            !now.htmlTruncated,
          ),
        );
      }
    }

    if (
      bothRead(now.contentBytes, was.contentBytes) &&
      was.contentBytes! > 0 &&
      now.contentBytes! >= was.contentBytes! * LIMITS.pageGrowthFactor &&
      now.contentBytes! >= LIMITS.pageGrowthMinBytes
    ) {
      events.push(
        base(page, "page-grown", "reachability", "info", at, {
          bytesFrom: was.contentBytes!,
          bytesTo: now.contentBytes!,
        }),
      );
    }

    // A cut-off document has a cut-off outline, so it says nothing here.
    const headingChanged =
      bothRead(now.headingSequence, was.headingSequence) &&
      now.headingSequence !== was.headingSequence &&
      now.htmlTruncated !== true &&
      was.htmlTruncated !== true;

    events.push(...specific);

    if (
      headingChanged &&
      !specific.some((event) => MORE_SPECIFIC.includes(event.kind))
    ) {
      events.push(
        base(page, "heading-structure-changed", "content", "info", at, {
          headingFrom: was.headingSequence!,
          headingTo: now.headingSequence!,
        }),
      );
    }

    /* A change of the main content that nothing above already names. */
    if (
      sameVersion(now, was) &&
      bothRead(now.contentHash, was.contentHash) &&
      now.contentHash !== was.contentHash &&
      !titleChanged &&
      !specific.some((event) => MORE_SPECIFIC.includes(event.kind))
    ) {
      contentChanges.push({
        pageId: row.pageId,
        capturedMs: at,
        page,
        delta:
          words !== null && sameVersion(now, was)
            ? words.to - words.from
            : null,
        event: base(page, "content-changed", "content", "info", at, {
          ...(words ? { wordsFrom: words.from, wordsTo: words.to } : {}),
        }),
      });
    }

    if (
      sameVersion(now, was) &&
      bothRead(now.frameHash, was.frameHash) &&
      now.frameHash !== was.frameHash
    ) {
      frameChanges.push({
        pageId: row.pageId,
        capturedMs: at,
        linksFrom: was.frameInternalLinkCount ?? 0,
        linksTo: now.frameInternalLinkCount ?? 0,
      });
    }
  }

  /* The same change on many pages is one row. The pattern is the words every
     page gained or lost: the text itself is only a hash. */
  for (const window of windows(contentChanges)) {
    const start = window[0]!.capturedMs;
    const checked = checkedBetween(
      checkCounts,
      start,
      start + LIMITS.siteWideWindowMs,
      "contentPages",
    );
    const byDelta = new Map<string, ContentChange[]>();
    for (const change of window) {
      const key = change.delta === null ? "none" : String(change.delta);
      byDelta.set(key, [...(byDelta.get(key) ?? []), change]);
    }
    for (const [key, group] of byDelta) {
      const distinct = new Set(group.map((change) => change.pageId)).size;
      if (key !== "none" && widespread(distinct, checked)) {
        events.push(
          projectEvent(
            "content-changed-many",
            "info",
            group[0]!.capturedMs,
            distinct,
            {
              pages: distinct,
              pagesChecked: checked,
              wordsDelta: Number(key),
            },
            `:${key}`,
          ),
        );
      } else {
        events.push(...group.map((change) => change.event));
      }
    }
  }

  for (const window of windows(frameChanges)) {
    const start = window[0]!.capturedMs;
    const changed = new Set(window.map((change) => change.pageId)).size;
    const checked = checkedBetween(
      checkCounts,
      start,
      start + LIMITS.siteWideWindowMs,
      "framePages",
    );
    // On a few pages a frame change is a widget or a template quirk: the
    // reader cannot act on it, and it is left out.
    if (!widespread(changed, checked)) continue;

    const linksFrom = window.reduce((sum, change) => sum + change.linksFrom, 0);
    const linksTo = window.reduce((sum, change) => sum + change.linksTo, 0);
    const lostLinks =
      linksFrom > 0 && linksTo <= linksFrom * (1 - LIMITS.frameLinksDropShare);
    events.push(
      projectEvent(
        "frame-changed",
        lostLinks ? "warn" : "info",
        start,
        changed,
        {
          pages: changed,
          pagesChecked: checked,
          frameLinksFrom: linksFrom,
          frameLinksTo: linksTo,
        },
      ),
    );
  }

  return events;
}

/**
 * The words of a page are back after a drop. The repository carried the
 * pre-drop value across checks; this names the first check that reached it.
 */
export function deriveContentRecoveries(
  rows: readonly ContentRecoveryRow[],
  pages: ReadonlyMap<number, PageIdentityRow>,
): OnpageEvent[] {
  return rows.flatMap((row) => {
    const page = pages.get(row.pageId);
    if (!page) return [];
    return [
      base(
        page,
        "content-recovered",
        "content",
        "info",
        row.capturedMs,
        {
          wordsFrom: row.dropWords,
          wordsTo: row.words,
          wordsBefore: row.preDropWords,
        },
        true,
      ),
    ];
  });
}

/**
 * How the project's pages are rendered changed. One row for the project: the
 * rendering job reads a sample of pages and sets a single mode. Dynamic means
 * the content needs a browser to appear.
 */
export function deriveRenderingEvents(
  rows: readonly RenderingEventRow[],
): OnpageEvent[] {
  return rows.flatMap((row) => {
    // "auto" is what a project has before the first detection, and the
    // first detection has nothing to differ from.
    if (
      row.previousMode === null ||
      row.previousMode === "auto" ||
      row.previousMode === row.renderingMode
    ) {
      return [];
    }
    const toClient = row.renderingMode === "dynamic";
    return [
      projectEvent(
        "rendering-changed",
        toClient ? "warn" : "info",
        row.capturedMs,
        1,
        { renderingFrom: row.previousMode, renderingTo: row.renderingMode },
      ),
    ];
  });
}
