import { componentLogger } from "#server/infra/logger";
import * as instanceSettingRepo from "#server/repositories/instance-setting.repo";
import {
  INSTANCE_SETTING_KEYS,
  INSTANCE_SETTINGS,
  type InstanceSettingKey,
  type InstanceSettingValue,
  type InstanceSettingValues,
  type InstanceSettingsPatch,
} from "~~/shared/utils/instance-settings";

/**
 * Reads and writes the instance settings (`shared/utils/instance-settings.ts`).
 * A missing row, or a stored value that no longer fits the key's schema, reads
 * as the key's default.
 */

const log = componentLogger("instanceSettings");

/**
 * The invalid value last reported per key. Every read of a setting goes
 * through `readValue`, so an invalid value would otherwise be logged on every
 * spend check and every admin page load; it is logged again only when the
 * stored value changes, or after it was fixed and broke again.
 */
const reportedInvalid = new Map<string, string>();

export function __resetReportedInvalidSettingsForTests(): void {
  reportedInvalid.clear();
}

function readValue<K extends InstanceSettingKey>(
  key: K,
  stored: unknown,
): InstanceSettingValue<K> {
  const parsed = INSTANCE_SETTINGS[key].schema.safeParse(stored);
  if (parsed.success) {
    reportedInvalid.delete(key);
  } else {
    // A stored value that no longer fits is a data error somebody must fix.
    // The caller still gets the default; the spend guard asks `invalid` too,
    // and the admin settings response lists the key.
    const fingerprint = JSON.stringify(stored) ?? "undefined";
    if (reportedInvalid.get(key) !== fingerprint) {
      reportedInvalid.set(key, fingerprint);
      log.error(
        { key, stored },
        "stored instance setting is invalid, the default is used",
      );
    }
  }
  return (
    parsed.success ? parsed.data : INSTANCE_SETTINGS[key].default
  ) as InstanceSettingValue<K>;
}

export type CheckedInstanceSettings = {
  values: InstanceSettingValues;
  /** Keys whose stored value does not fit the schema (their value is the default). */
  invalid: InstanceSettingKey[];
};

/** The settings, and which of them were stored in a form that is not valid. */
export async function getCheckedInstanceSettings(): Promise<CheckedInstanceSettings> {
  const rows = await instanceSettingRepo.findByKeys(INSTANCE_SETTING_KEYS);
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  const result: Record<string, unknown> = {};
  const invalid: InstanceSettingKey[] = [];
  for (const key of INSTANCE_SETTING_KEYS) {
    if (!stored.has(key)) {
      result[key] = INSTANCE_SETTINGS[key].default;
      continue;
    }
    result[key] = readValue(key, stored.get(key));
    if (!INSTANCE_SETTINGS[key].schema.safeParse(stored.get(key)).success) {
      invalid.push(key);
    }
  }
  return { values: result as InstanceSettingValues, invalid };
}

export async function getInstanceSettings(): Promise<InstanceSettingValues> {
  return (await getCheckedInstanceSettings()).values;
}

export async function getInstanceSetting<K extends InstanceSettingKey>(
  key: K,
): Promise<InstanceSettingValue<K>> {
  const [row] = await instanceSettingRepo.findByKeys([key]);
  return row
    ? readValue(key, row.value)
    : (INSTANCE_SETTINGS[key].default as InstanceSettingValue<K>);
}

/** `patch` must already be validated with `InstanceSettingsPatchSchema`. */
export async function updateInstanceSettings(
  adminUserId: string,
  patch: InstanceSettingsPatch,
): Promise<InstanceSettingValues> {
  const entries = Object.entries(patch)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => ({ key, value }));
  await instanceSettingRepo.upsertMany(entries, adminUserId);
  return getInstanceSettings();
}
