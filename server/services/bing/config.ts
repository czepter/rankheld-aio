import { ServiceError } from "#server/services/errors";
import { isBingOAuthConfigured } from "#server/utils/bing-oauth";

export function isBingConfigured(): boolean {
  return isBingOAuthConfigured();
}

/** 503 when the instance has no Bing OAuth client. */
export function assertBingConfigured(): void {
  if (!isBingOAuthConfigured()) {
    throw new ServiceError(503, "bing_not_configured");
  }
}
