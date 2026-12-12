import { EMPTY_ANALYTICS_SYNC_NOTES } from "~~/shared/utils/analytics-metrics";

import {
  asList,
  asNumber,
  asRecord,
  asText,
  requireNumber,
  unexpectedAnswer,
  visitCount,
} from "./answers";
import { AnalyticsClientError, isAnalyticsReauthError } from "./errors";
import type { AnalyticsAdapter } from "./factory";
import { createAnalyticsHttp } from "./http";
import {
  MATOMO_DAY_METRICS,
  MATOMO_ENTRY_DAYS_PER_REQUEST,
  MATOMO_ENTRY_METRICS,
  MATOMO_METHODS,
  MATOMO_ORGANIC_SEGMENT,
} from "./matomo-fields";
import type {
  AnalyticsDailyRow,
  AnalyticsLandingRow,
  AnalyticsSite,
  AnalyticsSyncWindow,
} from "./types";
import { daysOfWindow, splitWindow } from "./windows";

/**
 * Matomo's Reporting API. The token goes in the POST body only, never in the
 * address.
 */

/** Matomo itself said no, as opposed to an answer that did not arrive. */
class MatomoRefusal extends AnalyticsClientError {
  constructor() {
    super("The source rejected the request", "QUERY_ERROR");
  }
}

/** Matomo can answer 200 with `{result: "error"}`; its words stay there. */
function checkAnswer(answer: unknown): unknown {
  const body = answer as { result?: unknown; message?: unknown } | null;
  if (body?.result !== "error") return answer;
  if (/token_auth|authenticat|access/i.test(String(body.message ?? ""))) {
    throw new AnalyticsClientError("The token was refused", "AUTH_ERROR");
  }
  throw new MatomoRefusal();
}

function toSite(value: unknown): AnalyticsSite {
  const site = asRecord(value);
  const siteId = asText(site.idsite);
  if (!siteId) throw unexpectedAnswer();
  return {
    siteId,
    siteName: asText(site.name) ?? asText(site.main_url) ?? `Site ${siteId}`,
    accountName: null,
    accountId: null,
    currency: asText(site.currency),
    timeZone: asText(site.timezone),
  };
}

/** A ranged report: one entry per day, and nothing but days. */
function byDay(answer: unknown): [string, unknown][] {
  const entries = Object.entries(asRecord(answer));
  const days = entries.every(([date]) => /^\d{4}-\d{2}-\d{2}$/.test(date));
  if (entries.length === 0 || !days) throw unexpectedAnswer();
  return entries;
}

/** The numbers of one day, or null for a day without any. */
function dayValues(value: unknown): Record<string, unknown> | null {
  if (value === null || value === "") return null;
  if (Array.isArray(value)) {
    if (value.length > 1) throw unexpectedAnswer();
    return value.length === 1 ? asRecord(value[0]) : null;
  }
  return asRecord(value);
}

/** Visits that were not a bounce, stored as engaged visits. */
const notBounced = (visits: number, bounces: unknown): number | null => {
  const count = asNumber(bounces);
  return count === null ? null : Math.max(0, Math.round(visits - count));
};

export const createMatomoProvider: AnalyticsAdapter = ({
  apiBase,
  token,
  httpOptions,
  rateLimit,
}) => {
  const http = createAnalyticsHttp(httpOptions);

  async function call(
    method: string,
    params: Record<string, string> = {},
  ): Promise<unknown> {
    const query = new URLSearchParams({
      module: "API",
      format: "JSON",
      method,
    });
    return checkAnswer(
      await http({
        url: `${apiBase}/index.php?${query}`,
        form: { ...params, language: "en", token_auth: token },
      }),
    );
  }

  /**
   * A request about one site. A site the token may no longer view is refused
   * like a bad token; the site list tells the two apart.
   */
  async function siteCall(
    method: string,
    params: Record<string, string>,
  ): Promise<unknown> {
    try {
      return await call(method, params);
    } catch (refusal) {
      if (!isAnalyticsReauthError(refusal)) throw refusal;
      let sites: unknown[];
      try {
        sites = asList(await call(MATOMO_METHODS.sites));
      } catch (error) {
        throw isAnalyticsReauthError(error) ? refusal : error;
      }
      // Nothing left to view is what an anonymous request can look like too.
      if (sites.length === 0) throw refusal;
      throw new AnalyticsClientError(
        "The token cannot view this site",
        "PROPERTY_NOT_FOUND",
      );
    }
  }

  const report = (
    method: string,
    siteId: string,
    window: AnalyticsSyncWindow,
    extra: Record<string, string> = {},
  ) =>
    siteCall(method, {
      idSite: siteId,
      period: "day",
      date: `${window.from},${window.to}`,
      ...extra,
    });

  /**
   * Conversions and revenue per day, or null where the installation does not
   * report them: with the goals plugin off it answers with an error, or (read
   * from Matomo's source, not tried) with 403. Only asked after the visits of
   * the same site, so a refusal here is about the report, not the site. Every
   * other failure fails the sync: a month stored without conversions is not
   * fetched again.
   */
  async function goalsByDay(siteId: string, window: AnalyticsSyncWindow) {
    try {
      return new Map(
        byDay(
          await report(MATOMO_METHODS.goals, siteId, window, {
            segment: MATOMO_ORGANIC_SEGMENT,
          }),
        ),
      );
    } catch (error) {
      if (
        error instanceof MatomoRefusal ||
        (error instanceof AnalyticsClientError &&
          error.code === "PROPERTY_NOT_FOUND")
      ) {
        return null;
      }
      throw error;
    }
  }

  /**
   * The entry pages of a range, per day. A range whose answer is too large is
   * asked for again in halves, down to a single day.
   */
  async function entryPagesByDay(
    siteId: string,
    window: AnalyticsSyncWindow,
  ): Promise<[string, unknown][]> {
    try {
      return byDay(
        await report(MATOMO_METHODS.entryPages, siteId, window, {
          segment: MATOMO_ORGANIC_SEGMENT,
          flat: "1",
          filter_limit: "-1",
        }),
      );
    } catch (error) {
      const days = daysOfWindow(window).length;
      const tooLarge =
        error instanceof AnalyticsClientError && error.code === "TOO_LARGE";
      if (!tooLarge || days === 1) throw error;
      const entries: [string, unknown][] = [];
      for (const half of splitWindow(window, Math.ceil(days / 2))) {
        entries.push(...(await entryPagesByDay(siteId, half)));
      }
      return entries;
    }
  }

  /** Visits without the organic segment in the window, to tell them apart. */
  async function hasAnyVisits(siteId: string, window: AnalyticsSyncWindow) {
    const answer = await report(MATOMO_METHODS.visits, siteId, window);
    return byDay(answer).some(([, value]) => {
      const day = dayValues(value);
      return day !== null && visitCount(day, MATOMO_DAY_METRICS.visits) > 0;
    });
  }

  return {
    async listSites() {
      return asList(await call(MATOMO_METHODS.sites)).map(toSite);
    },

    async getSite(siteId) {
      const answer = await siteCall(MATOMO_METHODS.site, { idSite: siteId });
      const site = Array.isArray(answer) ? answer[0] : answer;
      if (!site) {
        throw new AnalyticsClientError(
          "Not found at the source",
          "PROPERTY_NOT_FOUND",
        );
      }
      return toSite(site);
    },

    async fetchDaily(site, window, options) {
      const notes = { ...EMPTY_ANALYTICS_SYNC_NOTES };
      const visits = byDay(
        await report(MATOMO_METHODS.visits, site.siteId, window, {
          segment: MATOMO_ORGANIC_SEGMENT,
        }),
      );
      const goals = await goalsByDay(site.siteId, window);

      const rows: AnalyticsDailyRow[] = [];
      for (const [date, value] of visits) {
        const day = dayValues(value);
        if (!day) continue;
        const sessions = visitCount(day, MATOMO_DAY_METRICS.visits);
        if (sessions === 0) continue;
        const goalsValue = goals?.get(date);
        const goal = goalsValue === undefined ? null : dayValues(goalsValue);
        // A day without goals has none; a value that cannot be read is
        // unknown, not zero.
        const measured = (metric: string) => {
          if (goals === null) return null;
          if (!goal || Object.keys(goal).length === 0) return 0;
          return asNumber(goal[metric]);
        };
        rows.push({
          date,
          sessions,
          activeUsers: requireNumber(day[MATOMO_DAY_METRICS.visitors]),
          engagedSessions: notBounced(
            sessions,
            day[MATOMO_DAY_METRICS.bounces],
          ),
          keyEvents: measured(MATOMO_DAY_METRICS.conversions),
          revenue: measured(MATOMO_DAY_METRICS.revenue),
        });
      }

      // An installation can refuse to work out a segment on demand and then
      // answers it with no data at all, which looks like no search visits.
      if (rows.length === 0 && options?.probeEmptySegment) {
        notes.segmentEmpty = await hasAnyVisits(site.siteId, window);
      }
      return { rows, notes };
    },

    async fetchLandingPages(site, window) {
      const notes = { ...EMPTY_ANALYTICS_SYNC_NOTES };
      const rows: AnalyticsLandingRow[] = [];
      for (const part of splitWindow(window, MATOMO_ENTRY_DAYS_PER_REQUEST)) {
        for (const [date, list] of await entryPagesByDay(site.siteId, part)) {
          if (list === null || list === "") continue;
          for (const item of asList(list)) {
            const row = asRecord(item);
            const address = asText(row.url);
            // The row an installation folds everything past its limit into is
            // not a page.
            if (row.is_summary || !address) {
              if (
                row.is_summary ||
                /(^|- )Others$/.test(asText(row.label) ?? "")
              ) {
                notes.otherRow = true;
              }
              continue;
            }
            const sessions = visitCount(row, MATOMO_ENTRY_METRICS.visits);
            if (sessions === 0 || !URL.canParse(address)) continue;
            const url = new URL(address);
            rows.push({
              date,
              host: url.host,
              landingPath: url.pathname,
              sessions,
              activeUsers: requireNumber(row[MATOMO_ENTRY_METRICS.visitors]),
              engagedSessions: notBounced(
                sessions,
                row[MATOMO_ENTRY_METRICS.bounces],
              ),
              keyEvents: null,
              revenue: null,
            });
          }
        }
      }
      return { rows, notes };
    },

    rateLimit: () => rateLimit,
  };
};
