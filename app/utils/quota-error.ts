import {
  PLANNED_RANKINGS_OVER_LIMIT_CODE,
  TRANSFER_SPEND_EXCEEDED_CODE,
} from "~~/shared/utils/account-spend";
import {
  MEASUREMENT_QUOTA_EXCEEDED_CODE,
  TRANSFER_QUOTA_EXCEEDED_CODE,
} from "~~/shared/utils/measurement-quota";

type Translate = (
  key: string,
  named: Record<string, unknown>,
  plural: number,
) => string;

/**
 * The sentence for a write the weekly measurement quota or the account's
 * monthly cap refused, else undefined. `$fetch` carries the server's payload under `data.data`.
 * `newOwner` names the person a project transfer was meant for.
 */
export function quotaErrorText(
  error: unknown,
  t: Translate,
  newOwner = "",
): string | undefined {
  const data = (
    error as {
      data?: {
        data?: { code?: string; requested?: number; free?: number };
      };
    } | null
  )?.data?.data;
  if (data?.code === TRANSFER_QUOTA_EXCEEDED_CODE) {
    return t("quota.transferExceeded", { name: newOwner }, 1);
  }
  if (data?.code === PLANNED_RANKINGS_OVER_LIMIT_CODE) {
    return t("cost.account.plannedOverLimit", {}, 1);
  }
  if (data?.code === TRANSFER_SPEND_EXCEEDED_CODE) {
    return t("cost.account.transferExceeded", { name: newOwner }, 1);
  }
  if (data?.code !== MEASUREMENT_QUOTA_EXCEEDED_CODE) return undefined;
  const needed = data.requested ?? 0;
  return t("quota.notEnough", { needed, free: data.free ?? 0 }, needed);
}
