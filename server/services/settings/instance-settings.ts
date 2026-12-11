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

function readValue<K extends InstanceSettingKey>(
  key: K,
  stored: unknown,
): InstanceSettingValue<K> {
  const parsed = INSTANCE_SETTINGS[key].schema.safeParse(stored);
  return (
    parsed.success ? parsed.data : INSTANCE_SETTINGS[key].default
  ) as InstanceSettingValue<K>;
}

export async function getInstanceSettings(): Promise<InstanceSettingValues> {
  const rows = await instanceSettingRepo.findByKeys(INSTANCE_SETTING_KEYS);
  const stored = new Map(rows.map((row) => [row.key, row.value]));
  const result: Record<string, unknown> = {};
  for (const key of INSTANCE_SETTING_KEYS) {
    result[key] = stored.has(key)
      ? readValue(key, stored.get(key))
      : INSTANCE_SETTINGS[key].default;
  }
  return result as InstanceSettingValues;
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
