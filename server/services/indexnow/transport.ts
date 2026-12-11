import { safeFetch } from "#server/infra/outbound/safe-fetch";
import { INDEXNOW_REQUEST_TIMEOUT_MS } from "~~/shared/utils/indexnow";

export type IndexNowRequestBody = {
  host: string;
  key: string;
  keyLocation: string;
  urlList: string[];
};

export type IndexNowTransportResult = {
  /** The HTTP status; null when no answer arrived. */
  status: number | null;
  /** Set when no answer arrived. */
  failure: "timeout" | "network_error" | null;
};

/** One POST to one IndexNow endpoint. The only code that sends to an engine. */
export type IndexNowTransport = (
  endpoint: string,
  body: IndexNowRequestBody,
) => Promise<IndexNowTransportResult>;

/**
 * Through `safeFetch` like every outbound request. A redirect is not followed:
 * an endpoint that answers with one is not the endpoint we meant.
 */
export const safeFetchTransport: IndexNowTransport = async (endpoint, body) => {
  const result = await safeFetch(endpoint, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json; charset=utf-8" },
    maxRedirects: 0,
    timeoutMs: INDEXNOW_REQUEST_TIMEOUT_MS,
    maxBytes: 4096,
    readBody: () => false,
  });

  if (result.error || result.finalStatus === null) {
    return {
      status: null,
      failure: result.error?.code === "TIMEOUT" ? "timeout" : "network_error",
    };
  }
  return { status: result.finalStatus, failure: null };
};
