import type { AnalyticsTokenConnectionRow } from "#server/repositories/analytics-token-connection.repo";
import { decryptToken } from "#server/utils/google-oauth";

import { createTokenProvider } from "./providers/factory";
import type { AnalyticsProvider } from "./providers/types";

export {
  isAnySourceConfigured,
  isSourceConfigured,
  isTokenStorageConfigured,
} from "#server/services/settings/analytics-gate";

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
