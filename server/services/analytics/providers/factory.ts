import type { AnalyticsTokenProviderId } from "~~/shared/utils/analytics-sources";

import { analyticsApiBase } from "./base-url";
import type { AnalyticsHttpOptions } from "./http";
import { createMatomoProvider } from "./matomo";
import { createPlausibleProvider } from "./plausible";
import { analyticsSource } from "./registry";
import type { AnalyticsProvider, AnalyticsRateLimit } from "./types";

/** What it takes to talk to one token connection. */
export type AnalyticsTokenCredentials = {
  provider: AnalyticsTokenProviderId;
  /** Null for the hosted service. */
  baseUrl: string | null;
  token: string;
  /** Who the request budget belongs to: the connection. */
  budgetKey: string;
};

export type AnalyticsAdapterContext = {
  /** Where the API is, without a trailing slash. */
  apiBase: string;
  token: string;
  /** For the adapter's client: the request budget of the connection. */
  httpOptions: AnalyticsHttpOptions;
  rateLimit: AnalyticsRateLimit;
  hosted: boolean;
};

export type AnalyticsAdapter = (
  context: AnalyticsAdapterContext,
) => AnalyticsProvider;

const ADAPTERS: Partial<Record<AnalyticsTokenProviderId, AnalyticsAdapter>> = {
  matomo: createMatomoProvider,
  plausible: createPlausibleProvider,
};

export function createTokenProvider(
  credentials: AnalyticsTokenCredentials,
): AnalyticsProvider {
  const { provider } = credentials;
  const adapter = ADAPTERS[provider];
  if (!adapter) throw new Error(`No adapter for ${provider}`);
  const access = analyticsSource(provider).tokenAccess!;
  const rateLimit: AnalyticsRateLimit = {
    key: `analytics:${provider}:${credentials.budgetKey}`,
    ...access.budget,
  };
  return adapter({
    apiBase: analyticsApiBase(provider, credentials.baseUrl),
    token: credentials.token,
    httpOptions: {
      budget: rateLimit,
      maxWaitSeconds: access.maxWaitSeconds,
    },
    rateLimit,
    hosted: credentials.baseUrl === null,
  });
}
