import type { PageStatusDistribution } from "~/composables/useProjectData";
import { pageCheckErrorCode } from "~~/shared/utils/page-check-error";

export type HttpStatusFilter = keyof PageStatusDistribution;

const httpStatusFilters = new Set<HttpStatusFilter>([
  "2xx",
  "3xx",
  "4xx",
  "5xx",
  "unknown",
]);

export function normalizeHttpStatusFilter(
  value: unknown,
): HttpStatusFilter | null {
  return typeof value === "string" &&
    httpStatusFilters.has(value as HttpStatusFilter)
    ? (value as HttpStatusFilter)
    : null;
}

export function httpStatusBucket(
  statusCode: number | null | undefined,
): HttpStatusFilter {
  if (typeof statusCode !== "number") return "unknown";
  if (statusCode >= 200 && statusCode < 300) return "2xx";
  if (statusCode >= 300 && statusCode < 400) return "3xx";
  if (statusCode >= 400 && statusCode < 500) return "4xx";
  if (statusCode >= 500 && statusCode < 600) return "5xx";
  return "unknown";
}

export function pageMatchesHttpStatus(
  page: { statusCode?: number | null },
  filter: HttpStatusFilter | null,
) {
  return filter === null || httpStatusBucket(page.statusCode) === filter;
}

export type PageStatusHistoryEvent = {
  checkedAt: string;
  statusCode: number | null;
  finalUrl?: string | null;
  errorMessage: string | null;
};

export type PageStatusTimelineEntry = {
  checkedAt: string;
  kind: "website-status" | "technical-error";
  label: string;
  detail: string | null;
  statusCode: number | null;
  count: number;
  hiddenCount: number;
  hiddenLabel: string | null;
  visibleChanges: number;
  totalChecks: number;
};

type ClassifiedPageStatusEvent = Omit<
  PageStatusTimelineEntry,
  "count" | "hiddenCount" | "hiddenLabel" | "visibleChanges" | "totalChecks"
> & {
  signature: string;
};

type Translate = (
  key: string,
  named?: Record<string, unknown>,
  plural?: number,
) => string;

const renderingErrorPattern = /browserless|render|crawler|fetch|timeout/i;

function normalizeTechnicalErrorSignature(message: string | null | undefined) {
  return (message ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

/** The reader's sentence for a stored failure, new code or old free text. */
export function pageCheckErrorText(
  t: Translate,
  stored: string | null | undefined,
): string | null {
  const code = pageCheckErrorCode(stored);
  return code ? t(`detail.page.history.errors.${code}`) : null;
}

function classifyPageStatusEvent(
  t: Translate,
  event: PageStatusHistoryEvent,
): ClassifiedPageStatusEvent {
  if (
    event.statusCode === 0 ||
    (event.statusCode === null && event.errorMessage)
  ) {
    const source = renderingErrorPattern.test(event.errorMessage ?? "")
      ? "renderingError"
      : "checkError";

    return {
      checkedAt: event.checkedAt,
      kind: "technical-error",
      label: t(`detail.page.history.${source}`),
      // Text from the code: a stored message is never shown as it is.
      detail: pageCheckErrorText(t, event.errorMessage),
      statusCode: null,
      signature: `technical-error:${source}:${normalizeTechnicalErrorSignature(event.errorMessage)}`,
    };
  }

  if (typeof event.statusCode === "number") {
    return {
      checkedAt: event.checkedAt,
      kind: "website-status",
      label: `HTTP ${event.statusCode}`,
      detail: null,
      statusCode: event.statusCode,
      signature: `website-status:${event.statusCode}`,
    };
  }

  return {
    checkedAt: event.checkedAt,
    kind: "website-status",
    label: t("detail.page.history.notAvailable"),
    detail: null,
    statusCode: null,
    signature: "website-status:unknown",
  };
}

export function buildPageStatusTimeline(
  t: Translate,
  events: PageStatusHistoryEvent[],
): PageStatusTimelineEntry[] {
  const totalChecks = events.length;
  const timeline: Array<PageStatusTimelineEntry & { signature: string }> = [];

  for (const event of events) {
    const classified = classifyPageStatusEvent(t, event);
    const current = timeline[timeline.length - 1];

    if (current?.signature === classified.signature) {
      current.count += 1;
      current.hiddenCount += 1;
      continue;
    }

    timeline.push({
      checkedAt: classified.checkedAt,
      kind: classified.kind,
      label: classified.label,
      detail: classified.detail,
      statusCode: classified.statusCode,
      count: 1,
      hiddenCount: 0,
      hiddenLabel: null,
      visibleChanges: 0,
      totalChecks,
      signature: classified.signature,
    });
  }

  const visibleChanges = timeline.length;

  return timeline.map(({ signature: _signature, ...entry }) => {
    const hiddenKey =
      entry.kind === "technical-error" ? "hiddenErrors" : "hiddenChecks";

    return {
      ...entry,
      hiddenLabel:
        entry.hiddenCount > 0
          ? t(
              `detail.page.history.${hiddenKey}`,
              { count: entry.hiddenCount },
              entry.hiddenCount,
            )
          : null,
      visibleChanges,
    };
  });
}
