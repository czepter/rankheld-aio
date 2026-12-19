import { describe, expect, it } from "vitest";

import { loadSfc, vue } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";
import { findAll, mount } from "../../test/mount";
import * as detailFormat from "~~/shared/utils/detail-format";

const item = (id: string, createdAt: string) => ({
  id,
  createdAt,
  finishedAt: null,
  status: "done" as const,
  scoreVersion: 1,
  pages: [],
});

async function setup(
  selectedId: string | null,
  onSelect = (_id: string) => {},
) {
  const component = await loadSfc(
    "app/components/app/PageComparisonAnalysisSelect.vue",
    {
      modules: { "~~/shared/utils/detail-format": detailFormat },
      globals: {
        computed: vue.computed,
        useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
      },
      render: true,
    },
  );
  return mount(
    component,
    () => ({
      list: [
        item("neu", "2026-12-14T09:40:00.000Z"),
        item("alt", "2026-11-02T08:15:00.000Z"),
      ],
      selectedId,
      onSelect,
    }),
    (app) =>
      app.component("AppPrototypeSelectFilter", {
        props: ["label", "modelValue", "options"],
        emits: ["update:modelValue"],
        setup:
          (
            props: Record<string, unknown>,
            { emit }: { emit: (...a: unknown[]) => void },
          ) =>
          () =>
            vue.h("select", {
              "data-label": props.label,
              "data-value": props.modelValue,
              "data-options": JSON.stringify(props.options),
              onPick: (id: string) => emit("update:modelValue", id),
            }),
      } as never),
  );
}

describe("PageComparisonAnalysisSelect", () => {
  it("is the filter labelled Analyse with the dates of the analyses", async () => {
    const root = await setup("alt");
    const select = findAll(root, (n) => n.tag === "select")[0]!;

    expect(select.props["data-label"]).toBe("Analyse");
    expect(select.props["data-value"]).toBe("alt");
    const options = JSON.parse(select.props["data-options"] as string) as {
      value: string;
      label: string;
    }[];
    expect(options.map((o) => o.value)).toEqual(["neu", "alt"]);
    expect(options[1]!.label).toMatch(/^02\.11\.2026, \d\d:\d\d$/);
  });

  it("falls back to the newest when nothing is selected", async () => {
    const root = await setup(null);
    expect(
      findAll(root, (n) => n.tag === "select")[0]!.props["data-value"],
    ).toBe("neu");
  });

  it("reports the chosen id", async () => {
    const chosen: string[] = [];
    const root = await setup("neu", (id) => chosen.push(id));
    const select = findAll(root, (n) => n.tag === "select")[0]!;
    (select.props.onPick as (id: string) => void)("alt");

    expect(chosen).toEqual(["alt"]);
  });
});
