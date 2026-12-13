import {
  EMPTY_ANALYTICS_SYNC_NOTES,
  type AnalyticsSyncNotes,
} from "~~/shared/utils/analytics-metrics";

import {
  GA_ARCHIVE_METRICS,
  GA_DIMENSIONS,
  GA_SYNC_PAGE_SIZE,
  gaDateToIso,
  organicChannelFilter,
  type GaRunReportRequest,
} from "../ga-fields";
import {
  gaRateLimit,
  type GaPropertyDetails,
  type GaPropertySummary,
  type GaReportResponse,
  type GaTransport,
} from "../ga-transport";
import type {
  AnalyticsCounts,
  AnalyticsProvider,
  AnalyticsSite,
  AnalyticsSyncWindow,
} from "./types";

/** Google Analytics 4 behind the provider interface. */

export function dailyRequest(
  window: AnalyticsSyncWindow,
  offset: number,
): GaRunReportRequest {
  return {
    startDate: window.from,
    endDate: window.to,
    dimensions: [GA_DIMENSIONS.date],
    metrics: [...GA_ARCHIVE_METRICS],
    dimensionFilter: organicChannelFilter,
    orderBy: [{ dimension: GA_DIMENSIONS.date }],
    limit: GA_SYNC_PAGE_SIZE,
    offset,
  };
}

export function landingPageRequest(
  window: AnalyticsSyncWindow,
  offset: number,
): GaRunReportRequest {
  return {
    startDate: window.from,
    endDate: window.to,
    dimensions: [
      GA_DIMENSIONS.date,
      GA_DIMENSIONS.hostName,
      GA_DIMENSIONS.landingPage,
    ],
    metrics: [...GA_ARCHIVE_METRICS],
    dimensionFilter: organicChannelFilter,
    orderBy: [
      { dimension: GA_DIMENSIONS.date },
      { dimension: GA_DIMENSIONS.hostName },
      { dimension: GA_DIMENSIONS.landingPage },
    ],
    limit: GA_SYNC_PAGE_SIZE,
    offset,
  };
}

/** All pages of one report; stops when the rows run out. */
async function fetchAllRows(
  transport: GaTransport,
  propertyId: string,
  build: (offset: number) => GaRunReportRequest,
  notes: AnalyticsSyncNotes,
) {
  const rows: GaReportResponse["rows"] = [];
  let offset = 0;
  for (;;) {
    const response = await transport.runReport(propertyId, build(offset));
    notes.sampled ||= response.metadata.sampled;
    notes.thresholded ||= response.metadata.thresholded;
    notes.otherRow ||= response.metadata.otherRow;
    rows.push(...response.rows);
    offset += response.rows.length;
    if (response.rows.length < GA_SYNC_PAGE_SIZE || offset >= response.rowCount)
      break;
  }
  return rows;
}

function toCounts(metrics: number[]): AnalyticsCounts {
  return {
    sessions: Math.round(metrics[0] ?? 0),
    activeUsers: Math.round(metrics[1] ?? 0),
    engagedSessions: Math.round(metrics[2] ?? 0),
    keyEvents: Math.round(metrics[3] ?? 0),
    revenue: metrics[4] ?? 0,
  };
}

function toSite(
  property: GaPropertySummary & Partial<GaPropertyDetails>,
): AnalyticsSite {
  return {
    siteId: property.propertyId,
    siteName: property.propertyName,
    accountName: property.accountName,
    accountId: property.accountId,
    currency: property.currency ?? null,
    timeZone: property.timeZone ?? null,
  };
}

export function createGoogleProvider(
  transport: GaTransport,
): AnalyticsProvider {
  return {
    async listSites() {
      return (await transport.listProperties()).map(toSite);
    },

    async getSite(siteId) {
      return toSite(await transport.getProperty(siteId));
    },

    async fetchDaily(site, window) {
      const notes = { ...EMPTY_ANALYTICS_SYNC_NOTES };
      const rows = await fetchAllRows(
        transport,
        site.siteId,
        (offset) => dailyRequest(window, offset),
        notes,
      );
      return {
        rows: rows.map((row) => ({
          date: gaDateToIso(row.dimensions[0] ?? ""),
          ...toCounts(row.metrics),
        })),
        notes,
      };
    },

    async fetchLandingPages(site, window) {
      const notes = { ...EMPTY_ANALYTICS_SYNC_NOTES };
      const rows = await fetchAllRows(
        transport,
        site.siteId,
        (offset) => landingPageRequest(window, offset),
        notes,
      );
      return {
        rows: rows.map((row) => ({
          date: gaDateToIso(row.dimensions[0] ?? ""),
          host: (row.dimensions[1] ?? "").trim(),
          landingPath: row.dimensions[2] ?? "",
          ...toCounts(row.metrics),
        })),
        notes,
      };
    },

    rateLimit: gaRateLimit,
    revoke: () => transport.revoke(),
  };
}
