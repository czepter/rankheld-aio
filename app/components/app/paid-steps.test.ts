/* Three places that change what the project pays: a related search tracked in
   one click, a group's frequency and the keyword's tracking drawer. None of
   them writes before the price was confirmed. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { useAddKeywordsPaid } from "../../composables/useAddKeywordsPaid";
import { useMoney } from "../../composables/useMoney";
import { usePaidAction } from "../../composables/usePaidAction";
import { useProjectSpend } from "../../composables/useProjectSpend";
import { germanT } from "../../test/locale-t";
import { loadSfc, vue as sfcVue } from "../../test/load-sfc";
import {
  click,
  findAll,
  mount,
  settle,
  textOf,
  vModelText,
} from "../../test/mount";
import { uiKit } from "../../test/ui-kit";
import * as accountTracking from "../../utils/account-tracking";
import * as bulkChange from "../../utils/bulk-change";
import * as detailFormat from "~~/shared/utils/detail-format";
import * as draft from "../../utils/keyword-tracking-draft";
import * as money from "~~/shared/utils/money";
import * as quotaError from "../../utils/quota-error";
import * as insights from "../../utils/serp-snapshot-insights";
import * as unknownRank from "../../utils/unknown-rank";
import * as estimateUtils from "../../../shared/utils/serp-cost-estimate";
import * as frequency from "../../../shared/utils/serp-fetch-frequency";

const i18n = () => ({ t: germanT, locale: vue.ref("de") });

/** `$fetch` that answers every price question with `expectedUsd`. */
function fetching(expectedUsd: number) {
  const quote = {
    matched: 1,
    newKeywords: 1,
    alreadyTracked: 0,
    operatorKeywords: 0,
    monthly: { typicalUsd: expectedUsd, worstCaseUsd: expectedUsd * 2 },
    byFrequencyAll: null,
    budget: null,
    estimate: {
      expectedUsd,
      maxUsd: expectedUsd * 2,
      units: expectedUsd ? 1 : 0,
    },
  };
  return vi.fn(async (url: string, _options?: unknown) =>
    url.endsWith("serp-cost-estimate") ? quote : { created: 1, updated: 2 },
  );
}

async function render(
  path: string,
  props: Record<string, unknown>,
  fetch: ReturnType<typeof fetching>,
  extra: Record<string, unknown> = {},
  stubs: Record<string, unknown> = {},
  nuxt: Record<string, unknown> = {},
) {
  const globals = {
    ref: sfcVue.ref,
    computed: sfcVue.computed,
    watch: sfcVue.watch,
    nextTick: sfcVue.nextTick,
    useId: () => "id",
    useNuxtApp: () => ({ $toast: { success: vi.fn() } }),
    $fetch: fetch,
    useI18n: i18n,
    useMoney,
    useLocalePath: () => (to: string) => to,
    useAccountTracking: () => ({ data: sfcVue.ref(null) }),
    useReturnFocus: () => {},
    useSerpCostEstimate: () => ({ estimate: sfcVue.ref(null) }),
  };
  vi.stubGlobal("$fetch", fetch);
  vi.stubGlobal("useI18n", i18n);
  vi.stubGlobal("useAsyncData", () => ({
    data: vue.ref(null),
    refresh: async () => {},
  }));
  const sfc = { ...sfcVue, vModelText };
  const load = (file: string) =>
    loadSfc(file, {
      modules: {
        vue: sfc,
        "~/composables/useAddKeywordsPaid": { useAddKeywordsPaid },
        "~/composables/usePaidAction": { usePaidAction },
        "~/utils/account-tracking": accountTracking,
        "~/utils/bulk-change": bulkChange,
        "~~/shared/utils/detail-format": detailFormat,
        "~/utils/keyword-tracking-draft": draft,
        "~/utils/quota-error": quotaError,
        "~~/shared/utils/money": money,
        "~/utils/serp-snapshot-insights": insights,
        "~/utils/unknown-rank": unknownRank,
        "~~/shared/utils/serp-cost-estimate": estimateUtils,
        "~~/shared/utils/serp-fetch-frequency": frequency,
        ...extra,
      },
      globals: { ...globals, useProjectSpend, ...nuxt },
      render: true,
    });
  const component = await load(path);
  const shared = {
    AppMeasurementQuotaLine: await load(
      "app/components/app/MeasurementQuotaLine.vue",
    ),
    AppPaidActionConfirm: await load(
      "app/components/app/PaidActionConfirm.vue",
    ),
    AppAddKeywordsConfirm: await load(
      "app/components/app/AddKeywordsConfirm.vue",
    ),
    AppKeywordBulkConfirm: await load(
      "app/components/app/KeywordBulkConfirm.vue",
    ),
  };
  const root = mount(
    component,
    () => props,
    (app) => {
      uiKit(app);
      app.config.warnHandler = () => {};
      for (const [name, child] of Object.entries({ ...shared, ...stubs })) {
        app.component(name, child as never);
      }
    },
  );
  const wait = async () => {
    await settle();
    await settle();
  };
  await wait();
  return {
    root,
    text: () => textOf(root).replace(/\s/g, " "),
    /** Every request except the price questions. */
    writes: () =>
      fetch.mock.calls.filter(([url]) => !url.endsWith("serp-cost-estimate")),
    async press(label: string) {
      click(root, label);
      await wait();
    },
    /** Presses the confirm button of the bar. */
    async confirm() {
      const [button] = findAll(
        root,
        (node) => "data-paid-confirm-button" in node.props,
      );
      (button!.props.onClick as () => void)();
      await wait();
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("tracking a related search", () => {
  const open = (fetch: ReturnType<typeof fetching>) => {
    const onTracked = vi.fn();
    return render(
      "app/components/app/KeywordDetailRelatedSearches.vue",
      {
        projectId: "p",
        snapshot: {
          featureItems: [
            { type: "related_searches", title: "fotograf jena preise" },
          ],
        },
        detail: {
          locationCode: 2276,
          languageCode: "de",
        },
        tracked: [],
        pathFor: (id: string) => id,
        onTracked,
      },
      fetch,
      {},
      {
        RhRowList: {
          setup:
            (
              _props: unknown,
              { slots }: { slots: { default?: () => never } },
            ) =>
            () =>
              sfcVue.h("section", slots.default?.()),
        },
      },
    ).then((page) => ({ ...page, onTracked }));
  };

  it("shows the price first and then creates the keyword", async () => {
    const page = await open(fetching(0.004));

    await page.press(germanT("serp.detail.relatedSearches.track"));

    expect(page.writes()).toEqual([]);
    expect(page.text()).toContain("0,004 $");
    await page.confirm();

    expect(page.writes()).toEqual([
      [
        "/api/projects/p/tracked-keywords",
        {
          method: "POST",
          body: {
            keywords: ["fotograf jena preise"],
            locationCode: 2276,
            languageCode: "de",
            maxCostUsd: 0.008,
          },
        },
      ],
    ]);
    expect(page.onTracked).toHaveBeenCalled();
  });
});

describe("the frequency of a group", () => {
  const open = (fetch: ReturnType<typeof fetching>) =>
    render(
      "app/components/app/SerpGroupFrequency.vue",
      {
        projectId: "p",
        keywords: [
          { id: "1", active: true, fetchFrequency: "low" },
          { id: "2", active: true, fetchFrequency: "low" },
        ],
      },
      fetch,
      {},
      Object.fromEntries(
        [
          "Select",
          "SelectTrigger",
          "SelectValue",
          "SelectContent",
          "SelectItem",
        ].map((name) => [name, { render: () => null }]),
      ),
    );
  const body = { ids: ["1", "2"], fetchFrequency: "medium" };

  it("asks before a change that costs more", async () => {
    const group = await open(fetching(1.2));

    await group.press(germanT("detail.serpGroup.apply"));

    expect(group.writes()).toEqual([]);
    await group.press(germanT("cost.bulk.confirm"));

    expect(group.writes()).toEqual([
      [
        "/api/projects/p/tracked-keywords/bulk-frequency",
        { method: "POST", body },
      ],
    ]);
  });

  it("runs a change that costs no more at once", async () => {
    const group = await open(fetching(0));

    await group.press(germanT("detail.serpGroup.apply"));

    expect(group.writes()).toHaveLength(1);
    expect(group.text()).not.toContain(germanT("cost.bulk.confirm"));
  });
});

describe("the tracking drawer", () => {
  const detail = {
    id: "1",
    keyword: "fotograf jena",
    device: "desktop",
    locationCode: 2276,
    languageCode: "de",
    active: true,
    fetchFrequency: "low",
    groupId: null,
    groupIsManual: false,
    targetPageUrl: null,
  };
  const open = (
    fetch: ReturnType<typeof fetching>,
    change: Record<string, unknown>,
    nuxt: Record<string, unknown> = {},
  ) => {
    const onChanged = vi.fn();
    return render(
      "app/components/app/KeywordDetailTrackingDialog.vue",
      {
        projectId: "p",
        detail,
        groups: [],
        pages: [],
        snapshot: null,
        placeName: "Deutschland",
        optionsFailed: false,
        open: true,
        onChanged,
      },
      fetch,
      {
        "~/components/ui/sheet": Object.fromEntries(
          ["Sheet", "SheetContent", "SheetDescription", "SheetTitle"].map(
            (name) => [name, name],
          ),
        ),
      },
      {
        AppKeywordTrackingPanel: {
          emits: ["update:draft"],
          setup:
            (_props: unknown, { emit }: { emit: (...a: unknown[]) => void }) =>
            () =>
              sfcVue.h(
                "button",
                { onClick: () => emit("update:draft", change) },
                "Ändern",
              ),
        },
      },
      nuxt,
    ).then((page) => ({ ...page, onChanged }));
  };
  const save = germanT("serp.detail.tracking.save");

  it("asks before a higher frequency is saved", async () => {
    const drawer = await open(fetching(1.2), { fetchFrequency: "high" });

    await drawer.press("Ändern");
    await drawer.press(save);

    expect(drawer.writes()).toEqual([]);
    await drawer.press(germanT("cost.bulk.confirm"));

    expect(drawer.writes()).toEqual([
      [
        "/api/projects/p/tracked-keywords/1",
        { method: "PATCH", body: { fetchFrequency: "high" } },
      ],
    ]);
    expect(drawer.onChanged).toHaveBeenCalled();
  });

  it("pauses without a price step", async () => {
    const drawer = await open(fetching(1.2), { active: false });

    await drawer.press("Ändern");
    await drawer.press(save);

    expect(drawer.writes()).toEqual([
      [
        "/api/projects/p/tracked-keywords/1",
        { method: "PATCH", body: { active: false } },
      ],
    ]);
  });

  it("shows the sentence when the server refuses for the quota", async () => {
    const fetch = fetching(1.2);
    const answer = fetch.getMockImplementation()!;
    fetch.mockImplementation(async (url, options) => {
      if (url.endsWith("serp-cost-estimate")) return answer(url, options);
      throw {
        statusCode: 409,
        data: {
          data: {
            code: "measurement_quota_exceeded",
            requested: 7,
            free: 0,
          },
        },
      };
    });
    const drawer = await open(fetch, { active: false });

    await drawer.press("Ändern");
    await drawer.press(save);

    expect(drawer.text()).toContain(
      "Das Kontingent reicht nicht: 7 Messungen pro Woche nötig, 0 frei.",
    );
    expect(drawer.onChanged).not.toHaveBeenCalled();
  });

  it("shows the resulting quota use once the draft changes it", async () => {
    const drawer = await open(
      fetching(1.2),
      { fetchFrequency: "high" },
      {
        useSerpCostEstimate: () => ({
          estimate: sfcVue.ref({
            matched: 1,
            byFrequencyAll: null,
            quota: { after: 49, limit: 70 },
          }),
        }),
      },
    );

    expect(drawer.text()).not.toContain("Messungen pro Woche");
    await drawer.press("Ändern");

    expect(drawer.text()).toContain("49 von 70 Messungen pro Woche verplant");
  });
});
