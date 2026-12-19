import { beforeAll, describe, expect, it } from "vitest";

import type { MilestoneTrack } from "~~/shared/types/milestones";
import { buildTrack } from "~~/shared/utils/milestones";

import { loadSfc, vue } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";
import { findAll, mount, textOf } from "../../test/mount";
import { uiKit } from "../../test/ui-kit";

const globals = {
  computed: vue.computed,
  useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
};

let Levels: unknown;
let Medal: unknown;

beforeAll(async () => {
  Medal = await loadSfc("app/components/app/MilestoneMedal.vue", {
    globals,
    render: true,
  });
  Levels = await loadSfc("app/components/app/MilestoneLevels.vue", {
    globals,
    render: true,
    modules: {
      "~~/shared/utils/locale-tag": await import("~~/shared/utils/locale-tag"),
      "~/utils/milestones": await import("../../utils/milestones"),
    },
  });
}, 30_000);

const series = (values: number[]) =>
  values.map((value, index) => ({
    date: new Date(Date.parse("2026-03-01T00:00:00Z") + index * 86_400_000)
      .toISOString()
      .slice(0, 10),
    value,
  }));

function render(tracks: MilestoneTrack[]) {
  return mount(
    Levels,
    () => ({ tracks }),
    (app) => {
      uiKit(app);
      app.component("AppMilestoneMedal", Medal as never);
    },
  );
}

const kinds = (root: ReturnType<typeof render>, key: string) =>
  findAll(
    root,
    (node) => node.tag === "section" && node.props["data-track"] === key,
  ).flatMap((row) =>
    findAll(row, (node) => node.tag === "li").map(
      (li) => li.props["data-kind"],
    ),
  );

describe("MilestoneLevels", () => {
  it("shows a row per track with its label", () => {
    const text = textOf(
      render([
        buildTrack("clicks", series([0, 100])),
        buildTrack("measures", null),
      ]),
    );
    expect(text).toContain("Klicks in 28 Tagen");
    expect(text).toContain("Erledigte Maßnahmen");
  });

  it("draws reached levels with their day, the next with its share, the rest as later", () => {
    const root = render([
      buildTrack("measures", series([0, 1, 2, 3, 4, 5, 6, 7])),
    ]);
    expect(kinds(root, "measures")).toEqual([
      "done",
      "done",
      "next",
      "later",
      "later",
      "later",
    ]);
    const text = textOf(root);
    expect(text).toContain("02.03.2026");
    expect(text).toContain("02.03.");
    expect(text).toContain("06.03.2026");
    expect(text).toContain("70 %");
  });

  it("shows every level as later for a track without data", () => {
    const root = render([buildTrack("top10", null)]);
    expect(kinds(root, "top10")).toEqual(Array(7).fill("later"));
    expect(textOf(root)).not.toContain("%");
  });

  it("shows at most seven medals of a long ladder", () => {
    const root = render([buildTrack("clicks", series([0]))]);
    expect(kinds(root, "clicks")).toHaveLength(7);
  });
});
