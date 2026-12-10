import * as userPropertyRepo from "#server/repositories/user-property.repo";
import {
  applyAccountTrackingPatch,
  normalizeStoredAccountTracking,
  type AccountTrackingPatch,
  type AccountTrackingSettings,
} from "~~/shared/utils/account-tracking";

/**
 * Per-user SERP tracking settings (monthly budget and tracking defaults),
 * stored as one `user_properties` row so a read is a single query and a write
 * replaces budget and defaults together.
 *
 * Deliberately NOT in the allow-list of `server/services/users/properties.ts`:
 * that list backs the generic preferences endpoint, which would otherwise let
 * a client write this value without the validation done here.
 */
export const ACCOUNT_TRACKING_PROPERTY_KEY = "account.serp-tracking";

export async function getAccountTrackingSettings(
  userId: string,
): Promise<AccountTrackingSettings> {
  const row = await userPropertyRepo.findByUserAndKey(
    userId,
    ACCOUNT_TRACKING_PROPERTY_KEY,
  );
  return normalizeStoredAccountTracking(row?.value);
}

/** `patch` must already be validated with `parseAccountTrackingPatch`. */
export async function updateAccountTrackingSettings(
  userId: string,
  patch: AccountTrackingPatch,
): Promise<AccountTrackingSettings> {
  return userPropertyRepo.modify(
    userId,
    ACCOUNT_TRACKING_PROPERTY_KEY,
    (stored) => {
      const next = applyAccountTrackingPatch(
        normalizeStoredAccountTracking(stored),
        patch,
      );
      return { value: next, result: next };
    },
  );
}
