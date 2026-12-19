import { Readable } from "node:stream";

import type { Connect } from "#server/infra/outbound/pinned-request";
import { createSafeFetch } from "#server/infra/outbound/safe-fetch";
import {
  __setBingTransportDepsForTests,
  type BingTransportDeps,
} from "#server/services/bing/transport";

/**
 * A fake Bing behind the real `safeFetch`: address checks, redirect rule and
 * size cap are the production ones, only DNS and the connection are replaced.
 * Nothing reaches the network. Fixture helpers below write Bing's shapes.
 */

export type FakeBingRequest = {
  url: URL;
  method: string;
  headers: Record<string, string>;
  body: string;
  /** The method name, e.g. `GetQueryStats`, or `token`. */
  methodName: string;
  params: URLSearchParams;
};

export type FakeBingAnswer = {
  status?: number;
  headers?: Record<string, string>;
  /** Sent as JSON; a string is sent as it is. */
  body?: unknown;
};

const PUBLIC_ADDRESS = "93.184.216.34";

export function fakeBingServer(
  handle: (
    request: FakeBingRequest,
  ) => FakeBingAnswer | Promise<FakeBingAnswer>,
  options: { install?: boolean } = {},
) {
  const requests: FakeBingRequest[] = [];
  const connect: Connect = async (url, _address, init) => {
    const body = init.body ? Buffer.from(init.body).toString("utf8") : "";
    const params = new URLSearchParams(url.search);
    const headers = init.headers as Record<string, string>;
    if (headers["content-type"] === "application/x-www-form-urlencoded") {
      for (const [key, value] of new URLSearchParams(body)) {
        params.append(key, value);
      }
    }
    const request: FakeBingRequest = {
      url,
      method: init.method ?? "GET",
      headers,
      body,
      methodName: url.pathname.split("/").pop() ?? "",
      params,
    };
    requests.push(request);
    const answer = await handle(request);
    const text =
      typeof answer.body === "string"
        ? answer.body
        : JSON.stringify(answer.body ?? {});
    return {
      status: answer.status ?? 200,
      headers: new Headers(answer.headers),
      body: Readable.from([Buffer.from(text)]),
    };
  };
  const deps: BingTransportDeps = {
    fetch: createSafeFetch({
      resolve: async () => [PUBLIC_ADDRESS],
      connect,
    }),
    limiter: async () => ({ allowed: true, resetAt: 0 }),
    sleep: async () => {},
  };
  if (options.install !== false) __setBingTransportDepsForTests(deps);
  return { requests, deps };
}

export function resetBingFakes(): void {
  __setBingTransportDepsForTests();
}

/** `/Date(ms-0700)/` for the local day `YYYY-MM-DD` at local midnight. */
export function wcfDate(day: string, offset = "-0700"): string {
  const sign = offset.startsWith("-") ? -1 : 1;
  const minutes = Number(offset.slice(1, 3)) * 60 + Number(offset.slice(3, 5));
  const localMidnight = Date.parse(`${day}T00:00:00Z`);
  const instant = localMidnight - sign * minutes * 60_000;
  return `/Date(${instant}${offset})/`;
}

/** The WCF envelope Bing wraps every answer in. */
export function wcf(payload: unknown): { d: unknown } {
  return { d: payload };
}

/** A 400 error body as Bing sends it. */
export function bingErrorBody(errorCode: number, message: string) {
  return { ErrorCode: errorCode, Message: message };
}

export const bingFixtures = {
  sites: (urls: { url: string; verified?: boolean }[]) =>
    wcf(
      urls.map((site) => ({
        __type: "Site:#Microsoft.Bing.Webmaster.Api",
        Url: site.url,
        IsVerified: site.verified ?? true,
        AuthenticationCode: "x",
        DnsVerificationCode: "y",
      })),
    ),
  traffic: (rows: { day: string; clicks: number; impressions: number }[]) =>
    wcf(
      rows.map((row) => ({
        __type: "RankAndTrafficStats:#Microsoft.Bing.Webmaster.Api",
        Date: wcfDate(row.day),
        Clicks: row.clicks,
        Impressions: row.impressions,
      })),
    ),
  queryStats: (
    rows: {
      query: string;
      day: string;
      clicks: number;
      impressions: number;
      clickPosition?: number;
      impressionPosition?: number;
    }[],
  ) =>
    wcf(
      rows.map((row) => ({
        __type: "QueryStats:#Microsoft.Bing.Webmaster.Api",
        Query: row.query,
        Date: wcfDate(row.day),
        Clicks: row.clicks,
        Impressions: row.impressions,
        AvgClickPosition: row.clickPosition ?? 0,
        AvgImpressionPosition: row.impressionPosition ?? 0,
      })),
    ),
  quota: (daily: number, monthly: number) =>
    wcf({ DailyQuota: daily, MonthlyQuota: monthly }),
  linkCounts: (links: { url: string; count: number }[], totalPages: number) =>
    wcf({
      Links: links.map((link) => ({ Url: link.url, Count: link.count })),
      TotalPages: totalPages,
    }),
};
