import { EMPTY_ANALYTICS_SYNC_NOTES } from "~~/shared/utils/analytics-metrics";

import {
  asList,
  asNumber,
  asRecord,
  asText,
  requireNumber,
  unexpectedAnswer,
} from "./answers";
import { AnalyticsClientError } from "./errors";
import type { AnalyticsAdapter } from "./factory";
import { createAnalyticsHttp } from "./http";
import {
  PLAUSIBLE_DIMENSIONS,
  PLAUSIBLE_MAX_PAGES,
  PLAUSIBLE_METRICS,
  PLAUSIBLE_ORGANIC_FILTER,
  PLAUSIBLE_PAGE_SIZE,
  PLAUSIBLE_QUERY_PATH,
  PLAUSIBLE_SITES_PAGE_SIZE,
  PLAUSIBLE_SITES_PATH,
} from "./plausible-fields";
import type {
  AnalyticsCounts,
  AnalyticsLandingRow,
  AnalyticsSite,
  AnalyticsSiteRef,
  AnalyticsSyncWindow,
} from "./types";
import { daysOfWindow } from "./windows";

/**
 * Plausible's Stats API, and its Sites API on the hosted service. A site is
 * its domain.
 */

/** A 400: the API does not accept this query, as opposed to failing on it. */
class RejectedQuery extends AnalyticsClientError {
  constructor() {
    super("The source rejected the query", "QUERY_ERROR");
  }
}

type ResultRow = { dimensions: string[]; counts: AnalyticsCounts };

/** A result row of a query for the given dimensions. */
function toRow(value: unknown, dimensions: string[]): ResultRow {
  const row = asRecord(value);
  // A row without the asked dimensions would be dropped further on, and the
  // stored rows of its day with it.
  const values = asList(row.dimensions).map((d) => asText(d) ?? "");
  const day = dimensions.indexOf(PLAUSIBLE_DIMENSIONS.day);
  if (
    values.length !== dimensions.length ||
    (day >= 0 && !/^\d{4}-\d{2}-\d{2}$/.test(values[day]!))
  ) {
    throw unexpectedAnswer();
  }
  const metrics = asList(row.metrics);
  const sessions = Math.round(requireNumber(metrics[0]));
  const bounceRate = asNumber(metrics[2]);
  return {
    dimensions: values,
    counts: {
      sessions,
      activeUsers: Math.round(requireNumber(metrics[1])),
      // Visits that were not a bounce; the source reports the rate in percent.
      engagedSessions:
        bounceRate === null
          ? null
          : Math.max(0, sessions - Math.round((sessions * bounceRate) / 100)),
      keyEvents: null,
      revenue: null,
    },
  };
}

function toSite(value: unknown): AnalyticsSite {
  const site = asRecord(value);
  const domain = asText(site.domain);
  if (!domain) throw unexpectedAnswer();
  return siteOfDomain(domain, asText(site.timezone));
}

function siteOfDomain(domain: string, timeZone: string | null): AnalyticsSite {
  return {
    siteId: domain,
    siteName: domain,
    accountName: null,
    accountId: null,
    currency: null,
    timeZone,
  };
}

export const createPlausibleProvider: AnalyticsAdapter = ({
  apiBase,
  token,
  httpOptions,
  rateLimit,
  hosted,
}) => {
  const http = createAnalyticsHttp({
    ...httpOptions,
    mapStatus: (status) => {
      if (status === 400) return new RejectedQuery();
      if (status === 402 || status === 403) {
        return new AnalyticsClientError(
          "The plan does not include API access",
          "PLAN_REQUIRED",
        );
      }
      return null;
    },
  });
  const headers = { authorization: `Bearer ${token}` };

  const query = (body: Record<string, unknown>) =>
    http({ url: `${apiBase}${PLAUSIBLE_QUERY_PATH}`, headers, json: body });

  /**
   * All pages of one organic search query. `truncated` says that reading
   * stopped before the source did: at the page cap, or at a page without a
   * new row.
   */
  async function queryRows(
    siteId: string,
    window: AnalyticsSyncWindow,
    dimensions: string[],
  ): Promise<{ rows: ResultRow[]; truncated: boolean }> {
    const rows: ResultRow[] = [];
    const seen = new Set<string>();
    let received = 0;
    for (let number = 0; number < PLAUSIBLE_MAX_PAGES; number += 1) {
      const answer = asRecord(
        await query({
          site_id: siteId,
          metrics: [...PLAUSIBLE_METRICS],
          date_range: [window.from, window.to],
          dimensions,
          filters: [PLAUSIBLE_ORGANIC_FILTER],
          pagination: { limit: PLAUSIBLE_PAGE_SIZE, offset: received },
          include: { total_rows: true },
        }),
      );
      const page = asList(answer.results).map((row) => toRow(row, dimensions));
      received += page.length;
      const known = rows.length;
      for (const row of page) {
        const key = row.dimensions.join("\u0000");
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push(row);
      }
      const total = asNumber(
        (answer.meta as Record<string, unknown> | undefined)?.total_rows,
      );
      const complete =
        total === null ? page.length < PLAUSIBLE_PAGE_SIZE : received >= total;
      if (complete || page.length === 0) return { rows, truncated: false };
      if (rows.length === known) break;
    }
    return { rows, truncated: true };
  }

  const landingRow = (
    date: string,
    [host, path]: string[],
    counts: AnalyticsCounts,
  ): AnalyticsLandingRow | null =>
    path?.startsWith("/")
      ? { date, host: host ?? "", landingPath: path, ...counts }
      : null;

  /**
   * Entry pages per day: in one query, or one query per day where the API
   * does not group by day and entry page together.
   */
  async function entryPages(
    site: AnalyticsSiteRef,
    window: AnalyticsSyncWindow,
  ): Promise<{ rows: (AnalyticsLandingRow | null)[]; truncated: boolean }> {
    const { day, entryHost, entryPage } = PLAUSIBLE_DIMENSIONS;
    try {
      const { rows, truncated } = await queryRows(site.siteId, window, [
        day,
        entryHost,
        entryPage,
      ]);
      return {
        rows: rows.map(({ dimensions: [date, ...rest], counts }) =>
          landingRow(date!, rest, counts),
        ),
        truncated,
      };
    } catch (error) {
      if (!(error instanceof RejectedQuery)) throw error;
    }
    const all: (AnalyticsLandingRow | null)[] = [];
    let cut = false;
    for (const date of daysOfWindow(window)) {
      const { rows, truncated } = await queryRows(
        site.siteId,
        { from: date, to: date },
        [entryHost, entryPage],
      );
      all.push(
        ...rows.map((row) => landingRow(date, row.dimensions, row.counts)),
      );
      cut ||= truncated;
    }
    return { rows: all, truncated: cut };
  }

  return {
    // Only the hosted service has a site list.
    async listSites() {
      const sites: AnalyticsSite[] = [];
      let after: string | null = null;
      for (let page = 0; page < 50; page += 1) {
        const params = new URLSearchParams({
          limit: String(PLAUSIBLE_SITES_PAGE_SIZE),
          ...(after ? { after } : {}),
        });
        const answer = asRecord(
          await http({
            url: `${apiBase}${PLAUSIBLE_SITES_PATH}?${params}`,
            headers,
          }),
        );
        sites.push(...asList(answer.sites).map(toSite));
        after = asText(
          (answer.meta as Record<string, unknown> | undefined)?.after,
        );
        if (!after) break;
      }
      return sites;
    },

    async getSite(siteId) {
      if (hosted) {
        return toSite(
          await http({
            url: `${apiBase}${PLAUSIBLE_SITES_PATH}/${encodeURIComponent(siteId)}`,
            headers,
          }),
        );
      }
      // An own installation has no Sites API: one small query proves that the
      // key may read the typed domain.
      asList(
        asRecord(
          await query({
            site_id: siteId,
            metrics: ["visits"],
            date_range: "day",
          }),
        ).results,
      );
      return siteOfDomain(siteId, null);
    },

    async fetchDaily(site, window) {
      const { rows } = await queryRows(site.siteId, window, [
        PLAUSIBLE_DIMENSIONS.day,
      ]);
      return {
        rows: rows
          .filter((row) => row.counts.sessions > 0)
          .map((row) => ({ date: row.dimensions[0]!, ...row.counts })),
        notes: { ...EMPTY_ANALYTICS_SYNC_NOTES },
      };
    },

    async fetchLandingPages(site, window) {
      const { rows, truncated } = await entryPages(site, window);
      return {
        rows: rows.filter(
          (row): row is AnalyticsLandingRow => row !== null && row.sessions > 0,
        ),
        notes: { ...EMPTY_ANALYTICS_SYNC_NOTES, otherRow: truncated },
      };
    },

    rateLimit: () => rateLimit,
  };
};
