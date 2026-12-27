import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { localeT } from "../../test/locale-t";
import { loadSfc, vue as sfcVue } from "../../test/load-sfc";
import { findAll, isDisabled, mount, textOf } from "../../test/mount";
import * as serpCostEstimate from "~~/shared/utils/serp-cost-estimate";
import * as serpFetchFrequency from "~~/shared/utils/serp-fetch-frequency";
import * as trackedKeywordBulk from "~~/shared/utils/tracked-keyword-bulk";
import type { ShownBulkCostEstimate } from "~~/shared/utils/serp-cost-estimate";

let language: "de" | "en" = "de";
const i18n = () => ({ t: localeT(language), locale: vue.ref(language) });

const LOADED_ESTIMATE: ShownBulkCostEstimate = {
  depth: 30,
  pagesPerTask: 4,
  pricesAsOf: "2026-01-01",
  matched: 10,
  current: { typicalUsd: 0.1, worstCaseUsd: 0.2 },
  byFrequency: {
    low: { typicalUsd: 0.05, worstCaseUsd: 0.1 },
    medium: { typicalUsd: 0.1, worstCaseUsd: 0.2 },
    high: { typicalUsd: 0.5, worstCaseUsd: 1.0 },
  },
  byFrequencyAll: {
    low: { typicalUsd: 0.05, worstCaseUsd: 0.1 },
    medium: { typicalUsd: 0.1, worstCaseUsd: 0.2 },
    high: { typicalUsd: 0.5, worstCaseUsd: 1.0 },
  },
  reactivate: { typicalUsd: 0.05, worstCaseUsd: 0.1 },
  quota: null,
  estimate: {
    expectedUsd: 0.1,
    maxUsd: 0.2,
    units: 10,
    assumptions: [],
    amountsVisible: true,
  },
};

async function mountBar(props: Record<string, unknown>) {
  const component = await loadSfc("app/components/app/KeywordBulkActionBar.vue", {
    modules: {
      "~~/shared/utils/serp-fetch-frequency": serpFetchFrequency,
      "~~/shared/utils/serp-cost-estimate": serpCostEstimate,
      "~~/shared/utils/tracked-keyword-bulk": trackedKeywordBulk,
    },
    globals: {
      useI18n: i18n,
      computed: sfcVue.computed,
    },
    render: true,
  });

  return mount(
    component,
    () => ({
      count: 10,
      groups: [{ id: "g1", name: "Group 1" }],
      pages: [{ id: "p1", url: "https://example.com/" }],
      ...props,
    }),
    (app) => {
      app.config.globalProperties.$t = localeT(language) as never;
      app.component(
        "AppActionSelect",
        sfcVue.defineComponent({
          props: {
            label: { type: String, required: true },
            options: { type: Array, default: () => [] },
            disabled: { type: Boolean, default: false },
          },
          setup(p) {
            return () =>
              sfcVue.h(
                "button",
                {
                  type: "button",
                  "data-action-select": p.label,
                  disabled: Boolean(p.disabled),
                },
                p.label,
              );
          },
        }),
      );
      app.component(
        "Button",
        sfcVue.defineComponent({
          props: {
            disabled: { type: Boolean, default: false },
            variant: { type: String, default: undefined },
            size: { type: String, default: undefined },
          },
          setup(p, { slots }) {
            return () =>
              sfcVue.h(
                "button",
                { type: "button", disabled: Boolean(p.disabled) },
                slots.default?.(),
              );
          },
        }),
      );
    },
  );
}

function buttonByLabel(
  root: Awaited<ReturnType<typeof mountBar>>,
  label: string,
) {
  const buttons = findAll(root, (el) => el.tag === "button");
  const match = buttons.find((el) => textOf(el).trim() === label);
  if (!match) {
    throw new Error(
      `Button "${label}" not found. Available: ${buttons.map((b) => textOf(b).trim()).join(", ")}`,
    );
  }
  return match;
}

afterEach(() => {
  language = "de";
  vi.unstubAllGlobals();
});

describe("KeywordBulkActionBar", () => {
  it("enables all bulk actions at exactly 200 selected keywords when cost estimate loaded", async () => {
    language = "en";
    const root = await mountBar({
      count: 200,
      estimate: LOADED_ESTIMATE,
      estimatePending: false,
      estimateFailed: false,
    });

    expect(isDisabled(buttonByLabel(root, "Assign group"))).toBe(false);
    expect(isDisabled(buttonByLabel(root, "Assign target page"))).toBe(false);
    expect(isDisabled(buttonByLabel(root, "Set frequency"))).toBe(false);
    expect(isDisabled(buttonByLabel(root, "Pause"))).toBe(false);
    expect(isDisabled(buttonByLabel(root, "Reactivate"))).toBe(false);
    expect(isDisabled(buttonByLabel(root, "Clear selection"))).toBe(false);

    const alerts = findAll(root, (el) => el.props.role === "alert");
    expect(alerts).toHaveLength(0);
  });

  it.each([
    { lang: "de" as const, expectedMax: "200", expectedCount: "201" },
    { lang: "en" as const, expectedMax: "200", expectedCount: "201" },
  ])(
    "locks all bulk actions at 201 selected keywords and shows limit alert ($lang)",
    async ({ lang, expectedMax, expectedCount }) => {
      language = lang;
      const t = localeT(lang);
      const root = await mountBar({
        count: 201,
        estimate: null,
        estimatePending: false,
        estimateFailed: false,
      });

      expect(
        isDisabled(buttonByLabel(root, t("serp.keywordsPage.bulkBar.assignGroup"))),
      ).toBe(true);
      expect(
        isDisabled(
          buttonByLabel(root, t("serp.keywordsPage.bulkBar.assignTargetPage")),
        ),
      ).toBe(true);
      expect(
        isDisabled(
          buttonByLabel(root, t("serp.keywordsPage.bulkBar.setFrequency")),
        ),
      ).toBe(true);
      expect(
        isDisabled(buttonByLabel(root, t("serp.keywordsPage.bulkBar.pause"))),
      ).toBe(true);
      expect(
        isDisabled(
          buttonByLabel(root, t("serp.keywordsPage.bulkBar.reactivate")),
        ),
      ).toBe(true);
      // Clear selection remains usable so the user can recover.
      expect(
        isDisabled(buttonByLabel(root, t("serp.keywordsPage.bulkBar.clear"))),
      ).toBe(false);

      const alerts = findAll(root, (el) => el.props.role === "alert");
      expect(alerts).toHaveLength(1);
      const alertText = textOf(alerts[0]!);
      expect(alertText).toContain(expectedMax);
      expect(alertText).toContain(expectedCount);
    },
  );

  it("keeps frequency and reactivate disabled while cost estimate is loading", async () => {
    language = "en";
    const root = await mountBar({
      count: 50,
      estimate: null,
      estimatePending: true,
      estimateFailed: false,
    });

    expect(isDisabled(buttonByLabel(root, "Assign group"))).toBe(false);
    expect(isDisabled(buttonByLabel(root, "Assign target page"))).toBe(false);
    expect(isDisabled(buttonByLabel(root, "Pause"))).toBe(false);
    expect(isDisabled(buttonByLabel(root, "Set frequency"))).toBe(true);
    expect(isDisabled(buttonByLabel(root, "Reactivate"))).toBe(true);

    const alerts = findAll(root, (el) => el.props.role === "alert");
    expect(alerts).toHaveLength(0);
  });

  it.each(["de", "en"] as const)(
    "keeps frequency and reactivate disabled and shows an error when cost estimate fails (%s)",
    async (lang) => {
      language = lang;
      const t = localeT(lang);
      const root = await mountBar({
        count: 50,
        estimate: null,
        estimatePending: false,
        estimateFailed: true,
      });

      expect(
        isDisabled(buttonByLabel(root, t("serp.keywordsPage.bulkBar.assignGroup"))),
      ).toBe(false);
      expect(
        isDisabled(
          buttonByLabel(root, t("serp.keywordsPage.bulkBar.assignTargetPage")),
        ),
      ).toBe(false);
      expect(
        isDisabled(buttonByLabel(root, t("serp.keywordsPage.bulkBar.pause"))),
      ).toBe(false);
      expect(
        isDisabled(
          buttonByLabel(root, t("serp.keywordsPage.bulkBar.setFrequency")),
        ),
      ).toBe(true);
      expect(
        isDisabled(
          buttonByLabel(root, t("serp.keywordsPage.bulkBar.reactivate")),
        ),
      ).toBe(true);

      const alerts = findAll(root, (el) => el.props.role === "alert");
      expect(alerts).toHaveLength(1);
      expect(textOf(alerts[0]!)).toContain(
        t("serp.keywordsPage.bulkBar.estimateFailed"),
      );
    },
  );
});
