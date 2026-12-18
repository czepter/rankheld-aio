import { beforeEach, expect, it, vi } from "vitest";

import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { instanceSettings } from "#server/db/schema.postgres";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const logged = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: logged.error,
  }),
}));

const {
  __resetReportedInvalidSettingsForTests,
  getCheckedInstanceSettings,
  getInstanceSetting,
} = await import("../instance-settings");

beforeEach(() => {
  logged.error.mockClear();
  __resetReportedInvalidSettingsForTests();
});

describeIntegration("an invalid stored instance setting", () => {
  it("is reported by the check and logged once, not on every read", async () => {
    await withCleanDb(async () => {
      await db
        .insert(instanceSettings)
        .values({ key: "spend.instanceDailyUsd", value: "twelve" });

      for (let n = 0; n < 5; n += 1) {
        const checked = await getCheckedInstanceSettings();
        expect(checked.invalid).toEqual(["spend.instanceDailyUsd"]);
        expect(await getInstanceSetting("spend.instanceDailyUsd")).toBeNull();
      }
      expect(logged.error).toHaveBeenCalledTimes(1);
    });
  });

  it("is logged again when the stored value changes, or breaks again after a fix", async () => {
    await withCleanDb(async () => {
      const key = "spend.instanceDailyUsd";
      const change = (value: unknown) =>
        db
          .update(instanceSettings)
          .set({ value })
          .where(eq(instanceSettings.key, key));
      await db.insert(instanceSettings).values({ key, value: "twelve" });
      await getCheckedInstanceSettings();

      await change("thirteen");
      await getCheckedInstanceSettings();
      expect(logged.error).toHaveBeenCalledTimes(2);

      await change(5);
      expect((await getCheckedInstanceSettings()).invalid).toEqual([]);
      await change("thirteen");
      await getCheckedInstanceSettings();
      expect(logged.error).toHaveBeenCalledTimes(3);
    });
  });
});
