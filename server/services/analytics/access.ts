import type { AnalyticsTokenConnectionRow } from "#server/repositories/analytics-token-connection.repo";
import {
  decryptToken,
  isGoogleOAuthConfigured,
} from "#server/utils/google-oauth";
import {
  ANALYTICS_PROVIDER_IDS,
  type AnalyticsProviderId,
} from "~~/shared/utils/analytics-sources";

import { createTokenProvider } from "./providers/factory";
import { analyticsSource } from "./providers/registry";
import type { AnalyticsProvider } from "./providers/types";

/** Tokens can only be stored with the encryption key set. */
export function isTokenStorageConfigured(): boolean {
  return Boolean(process.env.GSC_TOKEN_ENC_KEY);
}

/** Whether this instance can connect the source at all. */
export function isSourceConfigured(provider: AnalyticsProviderId): boolean {
  return analyticsSource(provider).auth === "oauth"
    ? isGoogleOAuthConfigured()
    : isTokenStorageConfigured();
}

export function isAnySourceConfigured(): boolean {
  return ANALYTICS_PROVIDER_IDS.some(isSourceConfigured);
}

/** The adapter of a stored token connection. */
export async function providerOfTokenConnection(
  connection: AnalyticsTokenConnectionRow,
): Promise<AnalyticsProvider> {
  return createTokenProvider({
    provider: connection.provider,
    baseUrl: connection.baseUrl,
    token: await decryptToken(connection.tokenEncrypted),
    budgetKey: String(connection.id),
  });
}
