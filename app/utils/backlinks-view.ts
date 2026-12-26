/**
 * The pure half of the backlinks page: request bodies, filter drafts, chart
 * series, dates and failure codes. No Vue, no `$fetch`.
 */
import type {
  BacklinkHistoryPoint,
  BacklinkSnapshot,
} from "~~/shared/types/backlinks";
import type {
  BacklinkDomainFilters,
  BacklinkLinkFilters,
  BacklinkLinkMode,
  BacklinkPageFilters,
} from "~~/shared/types/backlink-tables";
import type { BacklinkTableName } from "~~/shared/utils/backlink-table-limits";
import type { ResearchScope } from "~~/shared/utils/research-target";
import { BACKLINK_SPAM_THRESHOLD } from "~~/shared/utils/backlink-figures";

export type BacklinkTarget = { target: string; scope: ResearchScope };

export type BacklinkTabKey = "overview" | BacklinkTableName;

/** The folder scope has no backlink data, so it is not offered. */
export const BACKLINK_SCOPES = [
  "subdomains",
  "domain",
  "url",
] as const satisfies readonly ResearchScope[];

export type BacklinkSort = { key: string; dir: "asc" | "desc" };

/** One view of one table: what is priced, bought and shown. */
export type BacklinkView = {
  includeSpam: boolean;
  page: number;
  pageSize: number;
  sort: BacklinkSort;
  filters: BacklinkLinkFilters | BacklinkDomainFilters | BacklinkPageFilters;
  mode?: BacklinkLinkMode;
  sourceDomain?: string;
  sourceRootDomain?: string;
};

export const DEFAULT_SORT: Record<BacklinkTableName, BacklinkSort> = {
  links: { key: "firstSeen", dir: "desc" },
  referring_domains: { key: "rank", dir: "desc" },
  pages: { key: "backlinks", dir: "desc" },
};

export function defaultView(
  table: BacklinkTableName,
  includeSpam: boolean,
): BacklinkView {
  return {
    includeSpam,
    page: 1,
    pageSize: 50,
    sort: { ...DEFAULT_SORT[table] },
    filters: {},
    ...(table === "links" ? { mode: "one_per_domain" as const } : {}),
  };
}

/** The body of the table routes: only what the strict schemas know. */
export function tableBody(target: BacklinkTarget, view: BacklinkView) {
  const { filters, mode, sourceDomain, sourceRootDomain, ...rest } = view;
  return {
    ...target,
    ...rest,
    ...(Object.keys(filters).length ? { filters } : {}),
    ...(mode ? { mode } : {}),
    ...(sourceDomain ? { sourceDomain } : {}),
    ...(sourceRootDomain ? { sourceRootDomain } : {}),
  };
}

export type ViewChange =
  | "first"
  | "refresh"
  /** The page after the loaded ones, same sort and size (RANKH-170). */
  | "more"
  | "page"
  | "pageSize"
  | "sort"
  | "spam"
  | "mode"
  | "filter";

/** What a requested view changes against the shown one: it names the confirm bar. */
export function viewChange(
  shown: BacklinkView | null,
  next: BacklinkView,
): ViewChange {
  if (!shown) return "first";
  if (shown.includeSpam !== next.includeSpam) return "spam";
  if (shown.mode !== next.mode) return "mode";
  if (JSON.stringify(shown.filters) !== JSON.stringify(next.filters)) {
    return "filter";
  }
  if (JSON.stringify(shown.sort) !== JSON.stringify(next.sort)) return "sort";
  if (shown.pageSize !== next.pageSize) return "pageSize";
  if (shown.page !== next.page) return "page";
  return "refresh";
}

/** Title and button verb of the confirm bar for a change of a table view. */
export function confirmCopy(change: ViewChange, view: BacklinkView) {
  const keys: Record<ViewChange, string> = {
    first: "first",
    refresh: "refresh",
    more: "more",
    page: "page",
    pageSize: "pageSize",
    sort: "sort",
    spam: view.includeSpam ? "withSpam" : "withoutSpam",
    mode: view.mode === "all" ? "allLinks" : "perDomain",
    filter: "filter",
  };
  return {
    title: `research.backlinks.confirm.${keys[change]}`,
    params: { page: view.page, size: view.pageSize },
    verb: `research.backlinks.confirm.${change === "filter" ? "apply" : "load"}`,
  };
}

// ---------------------------------------------------------------------------
// Filter drafts: what the controls hold before "Anwenden".

export type FilterDraft = {
  include: string;
  exclude: string;
  domainRank: string;
  authority: string;
  spam: string;
  follow: string;
  backlinks: string;
  hideLost: boolean;
  hideBroken: boolean;
  onlyBroken: boolean;
};

export const emptyDraft = (): FilterDraft => ({
  include: "",
  exclude: "",
  domainRank: "",
  authority: "",
  spam: "",
  follow: "",
  backlinks: "",
  hideLost: false,
  hideBroken: false,
  onlyBroken: false,
});

/** Several words are several terms, each of which has to match. */
const terms = (text: string) => text.split(/\s+/).filter(Boolean);

/* A select value is "min:20" or "max:10". */
function range(value: string) {
  const [side, number] = value.split(":");
  if (!side || !number) return undefined;
  return side === "min" ? { min: Number(number) } : { max: Number(number) };
}

export function filtersFromDraft(
  table: BacklinkTableName,
  draft: FilterDraft,
): BacklinkView["filters"] {
  const include = terms(draft.include);
  const exclude = terms(draft.exclude);
  const spamScore = range(draft.spam);
  if (table === "links") {
    const sourceDomainRank = range(draft.domainRank);
    const linkAuthority = range(draft.authority);
    return {
      ...(include.length ? { include } : {}),
      ...(exclude.length ? { exclude } : {}),
      ...(sourceDomainRank ? { sourceDomainRank } : {}),
      ...(linkAuthority ? { linkAuthority } : {}),
      ...(spamScore ? { spamScore } : {}),
      ...(draft.follow
        ? { follow: draft.follow as "follow" | "nofollow" }
        : {}),
      ...(draft.hideLost ? { hideLost: true } : {}),
      ...(draft.hideBroken ? { hideBroken: true } : {}),
    };
  }
  if (table === "referring_domains") {
    const rank = range(draft.domainRank);
    const backlinks = range(draft.backlinks);
    return {
      ...(include.length ? { include } : {}),
      ...(exclude.length ? { exclude } : {}),
      ...(rank ? { rank } : {}),
      ...(backlinks ? { backlinks } : {}),
      ...(spamScore ? { spamScore } : {}),
    };
  }
  const backlinks = range(draft.backlinks);
  const search = draft.include.trim();
  return {
    ...(search ? { search } : {}),
    ...(backlinks ? { backlinks } : {}),
    ...(draft.onlyBroken ? { onlyBroken: true } : {}),
  };
}

const rangeValue = (value?: { min?: number; max?: number }) =>
  value?.min !== undefined
    ? `min:${value.min}`
    : value?.max !== undefined
      ? `max:${value.max}`
      : "";

export function draftFromFilters(
  filters: BacklinkView["filters"],
): FilterDraft {
  const f = filters as BacklinkLinkFilters &
    BacklinkDomainFilters &
    BacklinkPageFilters;
  return {
    include: f.search ?? f.include?.join(" ") ?? "",
    exclude: f.exclude?.join(" ") ?? "",
    domainRank: rangeValue(f.sourceDomainRank ?? f.rank),
    authority: rangeValue(f.linkAuthority),
    spam: rangeValue(f.spamScore),
    follow: f.follow && f.follow !== "both" ? f.follow : "",
    backlinks: rangeValue(f.backlinks),
    hideLost: f.hideLost === true,
    hideBroken: f.hideBroken === true,
    onlyBroken: f.onlyBroken === true,
  };
}

export const RANK_STEPS = ["min:20", "min:40", "min:60"];
export const BACKLINK_STEPS = ["min:2", "min:10", "min:100"];

/** A minimum at the spam threshold finds nothing while those links are hidden. */
export function spamSteps(includeSpam: boolean) {
  return [
    "max:10",
    "max:30",
    ...(includeSpam ? [`min:${BACKLINK_SPAM_THRESHOLD}`] : []),
  ];
}

// ---------------------------------------------------------------------------
// Charts.

export type GrowthMetric = "backlinks" | "referringDomains";

export type GrowthRow = {
  date: string;
  value: number | null;
  /** A figure the project recorded itself; else a month of the provider. */
  recorded: boolean;
};

/** The provider's months, then the days the project measured itself. */
export function growthRows(
  points: readonly BacklinkHistoryPoint[],
  snapshots: readonly BacklinkSnapshot[],
  metric: GrowthMetric,
): GrowthRow[] {
  const recorded = snapshots.filter(
    (row) => row.source !== "provider_history" && row[metric] !== null,
  );
  const measuredDays = new Set(recorded.map((row) => row.day));
  const rows: GrowthRow[] = [
    ...points
      .filter((point) => !measuredDays.has(point.date))
      .map((point) => ({
        date: point.date,
        value: point[metric],
        recorded: false,
      })),
    ...recorded.map((row) => ({
      date: row.day,
      value: row[metric],
      recorded: true,
    })),
  ];
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

export type NewLostRow = { month: string; added: number; lost: number };

export function newLostRows(
  points: readonly BacklinkHistoryPoint[],
  metric: GrowthMetric,
): NewLostRow[] {
  const added = metric === "backlinks" ? "newBacklinks" : "newReferringDomains";
  const lost =
    metric === "backlinks" ? "lostBacklinks" : "lostReferringDomains";
  return points
    .filter((point) => point[added] !== null || point[lost] !== null)
    .map((point) => ({
      month: point.month,
      added: point[added] ?? 0,
      lost: point[lost] ?? 0,
    }));
}

// ---------------------------------------------------------------------------
// Dates and pages.

const asUtc = (day: string) =>
  new Date(day.length === 7 ? `${day}-01T00:00:00Z` : day);

/** "Dez 2025" */
export function monthLabel(month: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
    .format(asUtc(month))
    .replace(".", "");
}

/** "04.12.2026" from a day or an ISO time. */
export function dayLabel(value: string | null, locale: string): string {
  if (!value) return "";
  return new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  }).format(asUtc(value.length === 10 ? `${value}T00:00:00Z` : value));
}

export type Age =
  | { key: "now" }
  | { key: "minutes" | "hours"; count: number }
  | { key: "date"; date: string };

/** How old an answer is; past a day it is its date. */
export function ageOf(at: string, now: Date, locale: string): Age {
  const minutes = Math.floor((now.getTime() - Date.parse(at)) / 60_000);
  if (minutes < 1) return { key: "now" };
  if (minutes < 60) return { key: "minutes", count: minutes };
  if (minutes < 24 * 60) {
    return { key: "hours", count: Math.floor(minutes / 60) };
  }
  return { key: "date", date: dayLabel(at, locale) };
}

/** The numbers of a pager: 1 2 3 … 6, the current page always among them. */
export function pagerItems(page: number, pages: number): (number | null)[] {
  if (pages <= 5) return Array.from({ length: pages }, (_, i) => i + 1);
  const near =
    page <= 3
      ? [1, 2, 3, pages]
      : page >= pages - 2
        ? [1, pages - 2, pages - 1, pages]
        : [1, page - 1, page, page + 1, pages];
  return near.flatMap((value, i) =>
    i > 0 && value - near[i - 1]! > 1 ? [null, value] : [value],
  );
}

/** The path of an address, for the target column. */
export function pathOf(url: string | null): string {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return url;
  }
}

// ---------------------------------------------------------------------------
// Failures.

export type BacklinkFailure = {
  code: string;
  reason?: string;
  count?: number;
  limit?: number;
};

/** The server's public code, from a `$fetch` error (a file download has a Blob). */
export async function failureOf(error: unknown): Promise<BacklinkFailure> {
  let body = (error as { data?: unknown })?.data;
  if (typeof Blob !== "undefined" && body instanceof Blob) {
    try {
      body = JSON.parse(await body.text());
    } catch {
      body = undefined;
    }
  }
  return failureFromData(body);
}

export function failureFromData(body: unknown): BacklinkFailure {
  const data = (body as { data?: Partial<BacklinkFailure> } | undefined)?.data;
  return {
    code: data?.code ?? "failed",
    reason: data?.reason,
    count: data?.count,
    limit: data?.limit,
  };
}

/** The states that stop the whole page, not one request. */
export type BacklinkGate = "enabled" | "provider";

export function gateOf(code: string): BacklinkGate | null {
  if (code === "backlinks_not_enabled") return "enabled";
  if (code === "provider_not_configured") return "provider";
  return null;
}

const KNOWN_CODES = [
  "backlinks_not_enabled",
  "backlinks_not_activated",
  "scope_not_supported",
  "condition_too_long",
  "invalid_filter",
  "page_too_deep",
  "result_expired",
  "nothing_loaded",
  "not_own_domain",
  "provider_timeout",
  "provider_failed",
];

/**
 * The i18n key and its values for a failure the page words itself; undefined
 * leaves the sentence to the confirm bar.
 */
export function failureText(
  failure: BacklinkFailure,
): { key: string; params?: Record<string, unknown> } | undefined {
  if (failure.code === "invalid_target") {
    return {
      key: `research.target.reason.${failure.reason ?? "invalid_domain"}`,
    };
  }
  if (failure.code === "too_many_filters") {
    const count = failure.count ?? 0;
    const limit = failure.limit ?? 0;
    return {
      key: "research.backlinks.error.tooManyFilters",
      params: { limit, count, over: count - limit },
    };
  }
  if (!KNOWN_CODES.includes(failure.code)) return undefined;
  return { key: `research.backlinks.error.${failure.code}` };
}
