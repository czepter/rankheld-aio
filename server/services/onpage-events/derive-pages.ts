import type {
  PageIdentityRow,
  SignalTransitionRow,
  StatusTransitionRow,
} from "#server/repositories/page.repo";
import type {
  OnpageEvent,
  OnpageEventData,
  OnpageEventKind,
} from "~~/shared/types/onpage-events";
import { ONPAGE_EVENT_THRESHOLDS as LIMITS } from "~~/shared/utils/onpage-event-thresholds";
import { pageCheckErrorCode } from "~~/shared/utils/page-check-error";

/**
 * Page events: every row here is a check that differs from the check before
 * it. Nothing is emitted for a repeat, and nothing for a page's first check,
 * which has nothing to differ from.
 */

const DAY_MS = 86_400_000;

/** Three changes within a day are no longer separate news. */
export const FLAP_WINDOW_MS = DAY_MS;
export const FLAP_MIN_CHANGES = 3;

export type PageLookup = ReadonlyMap<number, PageIdentityRow>;

/** "Fehler" stands for a check that got no answer at all. */
export const NO_RESPONSE = "Fehler";

/** The state a check left the page in, or null when it says nothing. */
export function statusState(
  statusCode: number | null,
  errorMessage: string | null,
): string | null {
  if (statusCode !== null) return String(statusCode);
  return errorMessage !== null ? NO_RESPONSE : null;
}

/** A loop is stored as "REDIRECT_LOOP <url>", before as "Redirect loop at <url>". */
const isLoop = (message: string | null) =>
  /redirect[ _]loop/i.test(message ?? "");

const isDown = (state: string) => state === NO_RESPONSE || Number(state) >= 400;

export function base(
  page: PageIdentityRow,
  kind: OnpageEventKind,
  category: OnpageEvent["category"],
  severity: OnpageEvent["severity"],
  atMs: number,
  data: OnpageEventData,
  recovery = false,
  discriminator = "",
): OnpageEvent {
  return {
    id: `${kind}:${page.cuid}:${atMs}${discriminator}`,
    kind,
    category,
    severity,
    recovery,
    at: new Date(atMs).toISOString(),
    count: 1,
    pageCuid: page.cuid,
    sitemapCuid: null,
    url: page.url,
    data,
  };
}

/* ── Status ────────────────────────────────────────────────────────────── */

function statusEvents(
  rows: readonly StatusTransitionRow[],
  pages: PageLookup,
): OnpageEvent[] {
  const downSince = new Map<number, number>();
  const events: OnpageEvent[] = [];

  for (const row of [...rows].sort((a, b) => a.capturedMs - b.capturedMs)) {
    const page = pages.get(row.pageId);
    if (!page) continue;
    // A loop that begins here is reported by `deriveRedirectLoops`.
    if (loopTransition(row) === "start") continue;

    const from = statusState(row.prevStatusCode, row.prevErrorMessage);
    const to = statusState(row.statusCode, row.errorMessage);
    if (from === null || to === null || from === to) continue;

    const wasDown = isDown(from);
    const nowDown = isDown(to);
    const data: OnpageEventData = { statusFrom: from, statusTo: to };

    if (nowDown && !wasDown) downSince.set(row.pageId, row.capturedMs);

    let event: OnpageEvent;
    if (wasDown && !nowDown) {
      const since = downSince.get(row.pageId);
      if (since !== undefined) data.downSince = new Date(since).toISOString();
      downSince.delete(row.pageId);
      event = base(
        page,
        "recovered",
        "reachability",
        "info",
        row.capturedMs,
        data,
        true,
      );
    } else {
      const severity =
        to === NO_RESPONSE || Number(to) >= 500
          ? "err"
          : nowDown
            ? "warn"
            : "info";
      event = base(
        page,
        "status-changed",
        "reachability",
        severity,
        row.capturedMs,
        data,
      );
    }
    events.push(event);
  }

  return events;
}

/**
 * Status changes of one page that follow each other within a day collapse
 * into one row at the latest change, once there are enough of them to call
 * the page unstable.
 */
function collapseFlapping(events: readonly OnpageEvent[]): OnpageEvent[] {
  const byPage = new Map<string, OnpageEvent[]>();
  for (const event of events) {
    const list = byPage.get(event.pageCuid!) ?? [];
    list.push(event);
    byPage.set(event.pageCuid!, list);
  }

  const out: OnpageEvent[] = [];
  for (const list of byPage.values()) {
    let cluster: OnpageEvent[] = [];
    const flush = () => {
      if (cluster.length >= FLAP_MIN_CHANGES) {
        const first = cluster[0]!;
        const last = cluster.at(-1)!;
        out.push({
          ...last,
          id: `status-flapping:${last.pageCuid}:${Date.parse(last.at)}`,
          kind: "status-flapping",
          severity: "warn",
          recovery: false,
          count: cluster.length,
          data: {
            statusFrom: first.data.statusFrom,
            statusTo: first.data.statusTo,
            statusLast: last.data.statusTo,
          },
        });
      } else {
        out.push(...cluster);
      }
      cluster = [];
    };

    for (const event of list) {
      const start = cluster[0];
      if (
        start &&
        Date.parse(event.at) - Date.parse(start.at) > FLAP_WINDOW_MS
      ) {
        flush();
      }
      cluster.push(event);
    }
    flush();
  }

  return out;
}

export function deriveStatusEvents(
  rows: readonly StatusTransitionRow[],
  pages: PageLookup,
): OnpageEvent[] {
  return collapseFlapping(statusEvents(rows, pages));
}

/* ── Redirect loops ───────────────────────────────────────────────────── */

const LOOP_AT = /redirect(?: loop at|_loop) (\S+)/i;

/** Scheme and host in lower case, no default port, no trailing slash. */
export function normaliseUrl(value: string): string {
  try {
    const url = new URL(value);
    const path =
      url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : "";
    return `${url.protocol}//${url.host}${path || "/"}${url.search}`;
  } catch {
    return value.trim();
  }
}

export type RedirectLoop = {
  /** The URLs round the cycle, the first one repeated at the end. */
  cycle: string[];
  /** The chain hit the hop limit without a cycle being found. */
  hopLimit: boolean;
};

/**
 * A loop in a check, read three ways that are OR-combined: a URL repeats in the
 * stored chain, the check's message names the URL it came back to, or the chain
 * reached the hop limit without ending in a response that is not a redirect.
 */
export function findRedirectLoop(
  row: Pick<StatusTransitionRow, "errorMessage" | "redirectChain">,
): RedirectLoop | null {
  const chain = row.redirectChain ?? [];
  const urls = chain.map((hop) => hop.url);
  const keys = urls.map(normaliseUrl);

  for (let at = 1; at < keys.length; at += 1) {
    const first = keys.indexOf(keys[at]!);
    if (first < at) {
      return { cycle: urls.slice(first, at + 1), hopLimit: false };
    }
  }

  const target = LOOP_AT.exec(row.errorMessage ?? "")?.[1];
  if (target) {
    const from = keys.indexOf(normaliseUrl(target));
    return {
      cycle:
        from >= 0
          ? [...urls.slice(from), target]
          : urls.length > 0
            ? [...urls, target]
            : [target, target],
      hopLimit: false,
    };
  }

  const last = chain.at(-1);
  if (
    chain.length > LIMITS.redirectMaxHops &&
    last &&
    last.status >= 300 &&
    last.status < 400
  ) {
    return { cycle: urls, hopLimit: true };
  }
  return null;
}

/** Whether this check begins or ends a loop, judged against the check before. */
function loopTransition(row: StatusTransitionRow): "start" | "end" | null {
  const now = findRedirectLoop(row) !== null;
  const was = row.prevLoopCandidate === true || isLoop(row.prevErrorMessage);
  if (now && !was) return "start";
  // A check that failed for another reason says nothing about the loop.
  if (!now && was && row.errorMessage === null) return "end";
  return null;
}

/**
 * A page whose redirects lead back to themselves, from the first check that
 * says so, and the first check after it that is free of it.
 */
export function deriveRedirectLoops(
  rows: readonly StatusTransitionRow[],
  pages: PageLookup,
): OnpageEvent[] {
  const events: OnpageEvent[] = [];
  for (const row of rows) {
    const page = pages.get(row.pageId);
    const transition = page ? loopTransition(row) : null;
    if (!page || !transition) continue;

    if (transition === "start") {
      const loop = findRedirectLoop(row)!;
      events.push(
        base(page, "redirect-loop", "redirects", "err", row.capturedMs, {
          // Code only: legacy rows hold raw error strings that can name internal hosts.
          errorMessage: pageCheckErrorCode(row.errorMessage),
          cycle: loop.cycle,
          hopLimit: loop.hopLimit,
        }),
      );
    } else {
      events.push(
        base(
          page,
          "redirect-loop-resolved",
          "redirects",
          "info",
          row.capturedMs,
          {},
          true,
        ),
      );
    }
  }
  return events;
}

/* ── Indexing and redirects ────────────────────────────────────────────── */

const NOINDEX = /\bnoindex\b|\bnone\b/i;

export const hasNoindex = (meta: string | null, header: string | null) =>
  NOINDEX.test(meta ?? "") || NOINDEX.test(header ?? "");

/** Meta robots and X-Robots-Tag as one readable value, null when both are unset. */
export function robotsText(meta: string | null, header: string | null) {
  const parts = [
    meta?.trim() || null,
    header?.trim() ? `X-Robots-Tag: ${header.trim()}` : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join(" · ") : null;
}

const isOk = (code: number | null) =>
  code !== null && code >= 200 && code < 300;

export function deriveSignalEvents(
  rows: readonly SignalTransitionRow[],
  pages: PageLookup,
): OnpageEvent[] {
  const events: OnpageEvent[] = [];

  for (const row of rows) {
    const page = pages.get(row.pageId);
    if (!page) continue;
    const at = row.capturedMs;

    /* Signals are read from a page that answers; on an error page they are
       absent, which says nothing about the page's own markup. */
    if (isOk(row.statusCode) && isOk(row.prevStatusCode)) {
      const was = hasNoindex(row.prevMetaRobots, row.prevXRobotsTag);
      const now = hasNoindex(row.metaRobots, row.xRobotsTag);
      if (was !== now) {
        events.push(
          base(
            page,
            now ? "noindex-set" : "noindex-removed",
            "indexing",
            now ? "err" : "info",
            at,
            {
              robotsFrom: robotsText(row.prevMetaRobots, row.prevXRobotsTag),
              robotsTo: robotsText(row.metaRobots, row.xRobotsTag),
            },
            !now,
          ),
        );
      }

      const canonicalWas = row.prevCanonicalUrl?.trim();
      const canonicalNow = row.canonicalUrl?.trim();
      if (canonicalWas && canonicalNow && canonicalWas !== canonicalNow) {
        events.push(
          base(page, "canonical-changed", "indexing", "warn", at, {
            canonicalFrom: canonicalWas,
            canonicalTo: canonicalNow,
          }),
        );
      }
    }

    /* A null title is "not read", so only two read titles can differ. */
    if (row.title !== null && row.prevTitle !== null) {
      const was = row.prevTitle.trim();
      const now = row.title.trim();
      if (was !== now) {
        const removed = was !== "" && now === "";
        events.push(
          base(
            page,
            removed ? "title-removed" : "title-changed",
            "content",
            removed ? "warn" : "info",
            at,
            { titleFrom: was, titleTo: now },
          ),
        );
      }
    }

    if (
      row.robotsBlocked !== null &&
      row.prevRobotsBlocked !== null &&
      row.robotsBlocked !== row.prevRobotsBlocked
    ) {
      events.push(
        base(
          page,
          row.robotsBlocked ? "robots-blocked" : "robots-allowed",
          "indexing",
          row.robotsBlocked ? "warn" : "info",
          at,
          {},
          !row.robotsBlocked,
        ),
      );
    }

    if (
      row.redirectCount !== null &&
      row.prevRedirectCount !== null &&
      row.prevRedirectCount <= LIMITS.redirectChainOk &&
      row.redirectCount >= LIMITS.redirectChainLong
    ) {
      events.push(
        base(page, "redirect-chain-longer", "redirects", "warn", at, {
          chainFrom: row.prevRedirectCount,
          chainTo: row.redirectCount,
        }),
      );
    }

    if (
      (row.redirectCount ?? 0) > 0 &&
      (row.prevRedirectCount ?? 0) > 0 &&
      row.finalUrl &&
      row.prevFinalUrl &&
      row.finalUrl !== row.prevFinalUrl
    ) {
      events.push(
        base(page, "redirect-target-changed", "redirects", "warn", at, {
          targetFrom: row.prevFinalUrl,
          targetTo: row.finalUrl,
        }),
      );
    }
  }

  return events;
}

/* ── Content ───────────────────────────────────────────────────────────── */

/**
 * Pages first seen on or after `fromDay`. The day the first page was seen is
 * the day the project was crawled for the first time, so everything found
 * then is the starting stock, not news.
 */
export function deriveDiscoveries(
  pages: Iterable<PageIdentityRow>,
  fromDay: string,
): OnpageEvent[] {
  const all = [...pages];
  const baseline = all
    .map((page) => page.firstSeenDate)
    .filter((day): day is string => day !== null)
    .sort()[0];

  return all.flatMap((page) => {
    const day = page.firstSeenDate;
    if (!day || day === baseline || day < fromDay) return [];

    const created = page.createdAt.getTime();
    const sameDay = new Date(created).toISOString().slice(0, 10) === day;
    const at = sameDay ? created : Date.parse(`${day}T00:00:00.000Z`);

    return [base(page, "page-discovered", "content", "info", at, {})];
  });
}
