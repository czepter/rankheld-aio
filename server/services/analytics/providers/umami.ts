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
import type {
  AnalyticsCounts,
  AnalyticsDailyRow,
  AnalyticsLandingRow,
  AnalyticsSite,
  AnalyticsSiteRef,
} from "./types";
import {
  UMAMI_MAX_PAGES,
  UMAMI_ORGANIC_REFERRER,
  UMAMI_PAGE_SIZE,
  UMAMI_SITES_PAGE_SIZE,
  UMAMI_VERSION_PROBE_PATH,
  UMAMI_WEBSITES_PATH,
} from "./umami-fields";
import { dayRangeInZone, daysOfWindow } from "./windows";

/**
 * Umami's REST API with an API key, on the hosted service or an own
 * installation. It takes instants, so every day is asked on its own, cut in
 * the time zone the user gave for the website.
 */

/** Only visits and visitors are read; the rest is not measured per source. */
function countsOf(value: Record<string, unknown>): AnalyticsCounts {
  return {
    sessions: Math.round(requireNumber(value.visits)),
    activeUsers: Math.round(requireNumber(value.visitors)),
    engagedSessions: null,
    keyEvents: null,
    revenue: null,
  };
}

/** The host of a website's domain field, which is free text. */
function hostOfDomain(domain: string): string {
  const withScheme = domain.includes("://") ? domain : `https://${domain}`;
  return URL.canParse(withScheme) ? new URL(withScheme).host : "";
}

function toSite(value: unknown): AnalyticsSite {
  const site = asRecord(value);
  const id = asText(site.id);
  if (!id) throw unexpectedAnswer();
  return {
    siteId: id,
    siteName: asText(site.name) ?? asText(site.domain) ?? id,
    accountName: null,
    accountId: null,
    currency: null,
    timeZone: null,
  };
}

export const createUmamiProvider: AnalyticsAdapter = ({
  apiBase,
  token,
  httpOptions,
  rateLimit,
  hosted,
}) => {
  const http = createAnalyticsHttp(httpOptions);
  const api = hosted ? apiBase : `${apiBase}/api`;
  const headers = { authorization: `Bearer ${token}` };
  const read = (path: string) => http({ url: `${api}${path}`, headers });

  /**
   * What a refused request means: an old installation knows no API keys, and
   * a website the key may not read is refused like a bad key.
   */
  async function explainRefusal(
    refusal: unknown,
    path: string,
  ): Promise<unknown> {
    const list = `${UMAMI_WEBSITES_PATH}?page=1&pageSize=1`;
    if (path.startsWith(`${UMAMI_WEBSITES_PATH}/`)) {
      try {
        await read(list);
        return new AnalyticsClientError(
          "The token cannot read this website",
          "PROPERTY_NOT_FOUND",
        );
      } catch (error) {
        if (!isAnalyticsReauthError(error)) return error;
      }
    }
    if (hosted) return refusal;
    try {
      await http({ url: `${api}${UMAMI_VERSION_PROBE_PATH}` });
    } catch (error) {
      if (
        error instanceof AnalyticsClientError &&
        error.code === "PROPERTY_NOT_FOUND"
      ) {
        return new AnalyticsClientError(
          "This version has no API keys",
          "VERSION_UNSUPPORTED",
        );
      }
    }
    return refusal;
  }

  async function get(path: string): Promise<unknown> {
    try {
      return await read(path);
    } catch (error) {
      if (!isAnalyticsReauthError(error)) throw error;
      throw await explainRefusal(error, path);
    }
  }

  const websitePath = (siteId: string) =>
    `${UMAMI_WEBSITES_PATH}/${encodeURIComponent(siteId)}`;

  /**
   * An administrator's key is never refused: a website that does not exist is
   * answered with `null`, and its statistics with zeros.
   */
  async function readWebsite(siteId: string): Promise<unknown> {
    const website = await get(websitePath(siteId));
    if (website === null) {
      throw new AnalyticsClientError(
        "The website does not exist",
        "PROPERTY_NOT_FOUND",
      );
    }
    return website;
  }

  function organicQuery(
    day: string,
    site: AnalyticsSiteRef,
    extra: Record<string, string> = {},
  ): string {
    const { startAt, endAt } = dayRangeInZone(day, site.timeZone ?? "UTC");
    return new URLSearchParams({
      startAt: String(startAt),
      endAt: String(endAt),
      referrer: UMAMI_ORGANIC_REFERRER,
      ...extra,
    }).toString();
  }

  /**
   * The entry pages of one day. `truncated` says that reading stopped before
   * the source did: at the page cap, or at a page without a new path.
   */
  async function entryPagesOfDay(
    site: AnalyticsSiteRef,
    host: string,
    date: string,
  ): Promise<{ rows: AnalyticsLandingRow[]; truncated: boolean }> {
    const rows: AnalyticsLandingRow[] = [];
    const seen = new Set<string>();
    for (let number = 0; number < UMAMI_MAX_PAGES; number += 1) {
      const query = organicQuery(date, site, {
        type: "entry",
        limit: String(UMAMI_PAGE_SIZE),
        offset: String(number * UMAMI_PAGE_SIZE),
      });
      const page = asList(
        await get(`${websitePath(site.siteId)}/metrics/expanded?${query}`),
      ).map(asRecord);
      const known = seen.size;
      for (const entry of page) {
        if (!("name" in entry)) throw unexpectedAnswer();
        const landingPath = asText(entry.name);
        if (landingPath === null || seen.has(landingPath)) continue;
        seen.add(landingPath);
        const counts = countsOf(entry);
        if (landingPath.startsWith("/") && counts.sessions > 0) {
          rows.push({ date, host, landingPath, ...counts });
        }
      }
      if (page.length < UMAMI_PAGE_SIZE) return { rows, truncated: false };
      if (seen.size === known) break;
    }
    return { rows, truncated: true };
  }

  return {
    async listSites() {
      const sites: AnalyticsSite[] = [];
      for (let page = 1; page <= 50; page += 1) {
        const params = new URLSearchParams({
          page: String(page),
          pageSize: String(UMAMI_SITES_PAGE_SIZE),
          includeTeams: "true",
        });
        const answer = asRecord(await get(`${UMAMI_WEBSITES_PATH}?${params}`));
        const data = asList(answer.data);
        sites.push(...data.map(toSite));
        const count = asNumber(answer.count) ?? 0;
        if (data.length === 0 || sites.length >= count) break;
      }
      return sites;
    },

    async getSite(siteId) {
      return toSite(await readWebsite(siteId));
    },

    async fetchDaily(site, window) {
      const rows: AnalyticsDailyRow[] = [];
      for (const date of daysOfWindow(window)) {
        const stats = asRecord(
          await get(
            `${websitePath(site.siteId)}/stats?${organicQuery(date, site)}`,
          ),
        );
        if (!("visits" in stats)) throw unexpectedAnswer();
        // A day without a visit sums to nothing.
        if (visitCount(stats, "visits") === 0) continue;
        rows.push({ date, ...countsOf(stats) });
      }
      return { rows, notes: { ...EMPTY_ANALYTICS_SYNC_NOTES } };
    },

    async fetchLandingPages(site, window) {
      const website = asRecord(await readWebsite(site.siteId));
      const host = hostOfDomain(asText(website.domain) ?? "");
      const rows: AnalyticsLandingRow[] = [];
      const notes = { ...EMPTY_ANALYTICS_SYNC_NOTES };
      for (const date of daysOfWindow(window)) {
        const day = await entryPagesOfDay(site, host, date);
        rows.push(...day.rows);
        notes.otherRow ||= day.truncated;
      }
      return { rows, notes };
    },

    rateLimit: () => rateLimit,
  };
};
