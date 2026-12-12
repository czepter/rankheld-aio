import { Readable } from "node:stream";

import type { Connect } from "#server/infra/outbound/pinned-request";
import { createSafeFetch } from "#server/infra/outbound/safe-fetch";
import { __setAnalyticsTransportForTests } from "#server/services/analytics/providers/http";

/**
 * A fake analytics source behind the real `safeFetch`: the address checks, the
 * redirect rule and the size cap are the production ones, only DNS and the
 * connection are replaced. Nothing reaches the network.
 */

export type FakeRequest = {
  url: URL;
  method: string;
  headers: Record<string, string>;
  /** The form or JSON body as sent. */
  body: string;
  /** Query parameters and form fields together. */
  params: URLSearchParams;
};

export type FakeAnswer = {
  status?: number;
  headers?: Record<string, string>;
  /** Sent as JSON; a string is sent as it is. */
  body?: unknown;
};

export const PUBLIC_ADDRESS = "93.184.216.34";

export function fakeAnalyticsServer(
  /** May be async, to do something while a sync is waiting for it. */
  handle: (request: FakeRequest) => FakeAnswer | Promise<FakeAnswer>,
  options: { address?: string } = {},
) {
  const requests: FakeRequest[] = [];
  const connect: Connect = async (url, _address, init) => {
    const body = init.body ? Buffer.from(init.body).toString("utf8") : "";
    const params = new URLSearchParams(url.search);
    const headers = init.headers as Record<string, string>;
    if (headers["content-type"] === "application/x-www-form-urlencoded") {
      for (const [key, value] of new URLSearchParams(body)) {
        params.append(key, value);
      }
    }
    const request = {
      url,
      method: init.method ?? "GET",
      headers,
      body,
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
  __setAnalyticsTransportForTests({
    fetch: createSafeFetch({
      resolve: async () => [options.address ?? PUBLIC_ADDRESS],
      connect,
    }),
    limiter: async () => ({ allowed: true, resetAt: 0 }),
    sleep: async () => {},
  });
  return { requests };
}

export function resetAnalyticsFakes(): void {
  __setAnalyticsTransportForTests();
}

/** Organic search numbers a fake source holds, in no source's own shape. */
export type FakeDay = {
  visits: number;
  visitors: number;
  bounces: number;
  conversions?: number;
  revenue?: number;
  /** Numbers per entry page. */
  pages?: {
    path: string;
    visits: number;
    visitors: number;
    bounces: number;
  }[];
};

export type FakeSourceOptions = {
  token: string;
  days: Record<string, FakeDay>;
  timeZone?: string;
};

/** The host every fake website lives on. */
export const FAKE_SITE_HOST = "shop.example.test";
