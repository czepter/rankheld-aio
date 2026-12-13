/*
 * What the analytics screens share: reading an error, printing days and
 * figures, and the words that differ from one source to the next.
 */
import type { AnalyticsProviderId } from "~~/shared/utils/analytics-sources";
import {
  deltaTone,
  formatPercentDelta,
  formatPointDelta,
  type DeltaTone,
  type DeltaTranslate,
} from "./rh-delta";
import { listDays } from "./rh-chart";

export type ApiError = {
  status: number | null;
  code: string | null;
  messages: { de?: string; en?: string } | null;
  data: Record<string, unknown>;
};

/** The status, code and data of a failed `$fetch`. */
export function apiError(error: unknown): ApiError {
  const failed = error as
    | {
        statusCode?: number;
        data?: { statusCode?: number; data?: Record<string, unknown> };
      }
    | null
    | undefined;
  const data = failed?.data?.data ?? {};
  return {
    status: failed?.statusCode ?? failed?.data?.statusCode ?? null,
    code: typeof data.code === "string" ? data.code : null,
    messages: (data.messages as ApiError["messages"]) ?? null,
    data,
  };
}

/* Codes the screens have their own words for; the rest reads as the server
   put it. */
const OWN_ERRORS: Record<string, string> = {
  analytics_unreachable: "analyticsUi.errors.unreachable",
  analytics_base_url_redirects: "analyticsUi.errors.redirects",
  analytics_version_unsupported: "analyticsUi.errors.version",
  analytics_plan_required: "analyticsUi.errors.plan",
  analytics_quota_exceeded: "analyticsUi.errors.quota",
};

export function analyticsErrorText(
  t: DeltaTranslate,
  locale: string,
  error: unknown,
  values: { source?: string; site?: string; provider?: string } = {},
): string {
  const { code, messages, data } = apiError(error);
  if (code === "analytics_property_not_accessible" && values.site) {
    if (values.provider === "umami" || values.provider === "plausible") {
      return t("analyticsUi.errors.siteDenied", {
        site: values.site,
        source: values.source ?? "",
      });
    }
  }
  const own = code ? OWN_ERRORS[code] : undefined;
  if (own) return t(own, { host: String(data.targetHost ?? "?") });
  const fromServer = locale.startsWith("en") ? messages?.en : messages?.de;
  return fromServer ?? t("analyticsUi.errors.generic", {});
}

const zonedDay = (iso: string) =>
  iso.length === 10 ? new Date(`${iso}T12:00:00Z`) : new Date(iso);

const localeTag = (locale: string) =>
  locale.startsWith("en") ? "en-GB" : "de-DE";

/** "02.12.2026" */
export const formatDate = (iso: string, locale = "de") =>
  zonedDay(iso).toLocaleDateString(localeTag(locale), {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });

/** "02.12." */
export const formatDayMonth = (iso: string, locale = "de") =>
  zonedDay(iso).toLocaleDateString(localeTag(locale), {
    day: "2-digit",
    month: "2-digit",
  });

/** "heute, 04:42", "gestern, 04:42" or "02.12., 04:42". */
export function formatWhen(
  t: DeltaTranslate,
  iso: string,
  locale = "de",
  now: Date = new Date(),
): string {
  const at = new Date(iso);
  const time = at.toLocaleTimeString(localeTag(locale), {
    hour: "2-digit",
    minute: "2-digit",
  });
  const dayOf = (date: Date) => date.toDateString();
  if (dayOf(at) === dayOf(now)) return t("analyticsUi.when.today", { time });
  const yesterday = new Date(now.getTime() - 86_400_000);
  if (dayOf(at) === dayOf(yesterday)) {
    return t("analyticsUi.when.yesterday", { time });
  }
  return `${formatDayMonth(iso, locale)}, ${time}`;
}

/** Calendar days from `from` to `to`, both counted. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
}

/** How far a backfill got: it runs from the oldest month to today. */
export function backfillProgress(
  dataTo: string | null,
  months: number,
  now: Date = new Date(),
): { loaded: number; total: number; percent: number } {
  const start = new Date(now);
  start.setUTCMonth(start.getUTCMonth() - months);
  const done = dataTo
    ? (Date.parse(dataTo) - start.getTime()) / (now.getTime() - start.getTime())
    : 0;
  const share = Math.min(Math.max(done, 0), 1);
  return {
    loaded: Math.round(share * months),
    total: months,
    percent: Math.round(share * 100),
  };
}

const integer = (value: number, locale: string) =>
  Math.round(value).toLocaleString(localeTag(locale));

export const formatCount = (value: number | null | undefined, locale = "de") =>
  value === null || value === undefined ? "—" : integer(value, locale);

/** A rate from 0 to 1 as "58". */
export const formatRate = (value: number | null | undefined, locale = "de") =>
  value === null || value === undefined ? "—" : integer(value * 100, locale);

export function formatMoney(
  value: number | null | undefined,
  currency: string | null | undefined,
  locale = "de",
): string {
  if (value === null || value === undefined) return "—";
  const options = { maximumFractionDigits: 0 } as const;
  return currency
    ? new Intl.NumberFormat(localeTag(locale), {
        ...options,
        style: "currency",
        currency,
      }).format(value)
    : new Intl.NumberFormat(localeTag(locale), options).format(value);
}

/** Google counts sessions; the token sources count visits. */
export const trafficWords = (provider: AnalyticsProviderId) =>
  provider === "google"
    ? {
        sessions: "analyticsUi.metrics.sessions",
        activeUsers: "analyticsUi.metrics.activeUsers",
        engagement: "analyticsUi.metrics.engagementRate",
        keyEvents: "analyticsUi.metrics.keyEvents",
        perDay: "analyticsUi.report.sessionsPerDay",
        byTraffic: "analyticsUi.report.bySessions",
      }
    : {
        sessions: "analyticsUi.metrics.visits",
        activeUsers: "analyticsUi.metrics.visitors",
        engagement: "analyticsUi.metrics.noBounce",
        keyEvents: "analyticsUi.metrics.conversions",
        perDay: "analyticsUi.report.visitsPerDay",
        byTraffic: "analyticsUi.report.byVisits",
      };

export type Figures = {
  sessions: number;
  activeUsers: number;
  engagementRate: number | null;
  keyEvents: number | null;
  revenue: number | null;
};

export type FigureSource = {
  provider: AnalyticsProviderId;
  capabilities: Record<
    "activeUsers" | "engagedSessions" | "keyEvents" | "revenue",
    { day: boolean; landingPage: boolean }
  >;
  currency?: string | null;
  showRevenue: boolean;
  current: Figures;
  previous: Figures;
  /** False while the comparison range is only partly stored. */
  comparable: boolean;
};

export type AnalyticsKpi = {
  key: string;
  label: string;
  value: string;
  unit?: string;
  change: string | null;
  tone: DeltaTone;
};

const percentChange = (now: number | null, before: number | null) =>
  now === null || before === null || before === 0
    ? null
    : ((now - before) / before) * 100;

/**
 * The figures of a range with their change. A figure the source does not
 * measure has no tile; one it measures but did not answer reads "—".
 */
export function analyticsKpis(
  t: DeltaTranslate,
  source: FigureSource,
  options: { revenue: boolean; locale?: string },
): AnalyticsKpi[] {
  const { current, previous, capabilities, comparable } = source;
  const locale = options.locale ?? "de";
  const words = trafficWords(source.provider);
  const tile = (
    key: string,
    label: string,
    value: string,
    now: number | null,
    before: number | null,
  ): AnalyticsKpi => {
    const delta = comparable ? percentChange(now, before) : null;
    return {
      key,
      label: t(label, {}),
      value,
      change: delta === null ? null : formatPercentDelta(delta),
      tone: deltaTone(delta, { digits: 1 }),
    };
  };

  const kpis = [
    tile(
      "sessions",
      words.sessions,
      formatCount(current.sessions, locale),
      current.sessions,
      previous.sessions,
    ),
  ];
  if (capabilities.activeUsers.day) {
    kpis.push(
      tile(
        "activeUsers",
        words.activeUsers,
        formatCount(current.activeUsers, locale),
        current.activeUsers,
        previous.activeUsers,
      ),
    );
  }
  if (capabilities.engagedSessions.day) {
    const points =
      comparable &&
      current.engagementRate !== null &&
      previous.engagementRate !== null
        ? (current.engagementRate - previous.engagementRate) * 100
        : null;
    kpis.push({
      key: "engagementRate",
      label: t(words.engagement, {}),
      value: formatRate(current.engagementRate, locale),
      unit: current.engagementRate === null ? undefined : "%",
      change:
        points === null
          ? null
          : formatPointDelta(t, Math.round(points * 10) / 10),
      tone: deltaTone(points, { digits: 1 }),
    });
  }
  if (capabilities.keyEvents.day) {
    kpis.push(
      tile(
        "keyEvents",
        words.keyEvents,
        formatCount(current.keyEvents, locale),
        current.keyEvents,
        previous.keyEvents,
      ),
    );
  }
  if (options.revenue && source.showRevenue) {
    kpis.push(
      tile(
        "revenue",
        "analyticsUi.metrics.revenue",
        formatMoney(current.revenue, source.currency, locale),
        current.revenue,
        previous.revenue,
      ),
    );
  }
  return kpis;
}

/**
 * Sessions per day over a range. A stored day is missing when nobody came, so
 * it counts as 0; days before the first stored one are unknown.
 */
export function sessionPoints(
  range: { startDate: string; endDate: string },
  dataFrom: string,
  series: ReadonlyArray<{ date: string; sessions: number }>,
): Array<{ date: string; value: number | null }> {
  const byDay = new Map(series.map((day) => [day.date, day.sessions]));
  return listDays(range.startDate, range.endDate).map((date) => ({
    date,
    value: date < dataFrom ? null : (byDay.get(date) ?? 0),
  }));
}
