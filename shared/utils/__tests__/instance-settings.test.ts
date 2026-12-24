import { describe, expect, it } from "vitest";

import {
  INSTANCE_SETTING_KEYS,
  INSTANCE_SETTINGS,
  InstanceSettingsPatchSchema,
  SPEND_LIMIT_KEYS,
  isInstanceSettingKey,
} from "../instance-settings";

describe("instance settings registry", () => {
  it("ships every limit as no limit, so a fresh instance refuses nothing", () => {
    for (const key of SPEND_LIMIT_KEYS) {
      expect(INSTANCE_SETTINGS[key].default).toBeNull();
    }
    expect(INSTANCE_SETTINGS["spend.adhocCeilingPercent"].default).toBe(90);
    // Users work in units; money is an admin-area matter until an operator says so.
    expect(INSTANCE_SETTINGS["spend.ownersSeeAmounts"].default).toBe(false);
    // Backlink data needs the provider's product: off until an operator says so.
    expect(INSTANCE_SETTINGS["backlinks.enabled"].default).toBe(false);
  });

  it("keeps analytics connecting closed unless an operator opens it", () => {
    const setting = INSTANCE_SETTINGS["analytics.connectForEveryone"];
    expect(setting.default).toBe(false);
    expect(setting.schema.safeParse("yes").success).toBe(false);
  });

  it("recognises only registered keys", () => {
    expect(isInstanceSettingKey("spend.instanceDailyUsd")).toBe(true);
    expect(isInstanceSettingKey("toString")).toBe(false);
    // Not a count: every feature that adds a setting would have to touch it.
    expect(INSTANCE_SETTING_KEYS).toEqual(
      expect.arrayContaining([
        "spend.ownersSeeAmounts",
        "research.maxSavedKeywordsPerProject",
        "research.serpPreview.maxReads",
        "backlinks.enabled",
      ]),
    );
  });
});

describe("InstanceSettingsPatchSchema", () => {
  it("accepts any subset and null as 'no limit'", () => {
    expect(
      InstanceSettingsPatchSchema.safeParse({
        "spend.instanceDailyUsd": 12.5,
        "spend.instanceMonthlyUsd": null,
      }).success,
    ).toBe(true);
  });

  it("rejects an empty patch and unknown keys", () => {
    expect(InstanceSettingsPatchSchema.safeParse({}).success).toBe(false);
    expect(
      InstanceSettingsPatchSchema.safeParse({ "spend.nope": 1 }).success,
    ).toBe(false);
  });

  it("rejects negative amounts, a third decimal and a ceiling outside 1–100", () => {
    const parse = (value: unknown) =>
      InstanceSettingsPatchSchema.safeParse(value).success;
    expect(parse({ "spend.instanceDailyUsd": -1 })).toBe(false);
    expect(parse({ "spend.instanceDailyUsd": 1.005 })).toBe(false);
    expect(parse({ "spend.adhocCeilingPercent": 0 })).toBe(false);
    expect(parse({ "spend.adhocCeilingPercent": 101 })).toBe(false);
    expect(parse({ "spend.adhocCeilingPercent": 100 })).toBe(true);
  });

  it("takes a tier and a list of AI searches without duplicates", () => {
    const parse = (value: unknown) =>
      InstanceSettingsPatchSchema.safeParse(value).success;
    for (const access of ["off", "admins", "everyone"]) {
      expect(parse({ "aiVisibility.access": access })).toBe(true);
    }
    expect(parse({ "aiVisibility.access": true })).toBe(false);
    expect(parse({ "aiVisibility.engines": ["gemini"] })).toBe(true);
    for (const engines of [[], ["gemini", "gemini"], ["bing"]]) {
      expect(parse({ "aiVisibility.engines": engines })).toBe(false);
    }
  });
});
