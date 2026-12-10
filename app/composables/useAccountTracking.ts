import type { AccountTrackingSettings } from "~~/shared/utils/account-tracking";

/** Cache key of the account's tracking settings. */
export const ACCOUNT_TRACKING_KEY = "account-tracking";

/**
 * The account's tracking defaults and budget. Client-only and lazy: dialogs
 * use it to preselect values and a failure simply leaves them at the system
 * defaults.
 */
export function useAccountTracking() {
  return useAsyncData(
    ACCOUNT_TRACKING_KEY,
    () => $fetch<AccountTrackingSettings>("/api/account/tracking"),
    { server: false, lazy: true, default: () => null },
  );
}
