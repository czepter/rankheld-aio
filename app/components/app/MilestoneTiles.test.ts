import { beforeAll, describe, expect, it } from "vitest";

import type { MilestoneKey, MilestoneTrack } from "~~/shared/types/milestones";
import { buildTrack } from "~~/shared/utils/milestones";

import { loadSfc, vue } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";
import { findAll, mount, textOf } from "../../test/mount";
import { uiKit } from "../../test/ui-kit";

const globals = {
  computed: vue.computed,
  ref: vue.ref,
  useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
  useLocalePath: () => (path: string) => path,
};

let Tiles: unknown;
let kit: (app: Parameters<typeof uiKit>[0]) => void;

beforeAll(async () => {
  const kpiGlobals = { ...globals };
  const strip = await loadSfc("app/components/rh/RhDetailKpiStrip.vue", {
    globals,
    render: true,
  });
  const kpi = await loadSfc("app/components/rh/RhKpi.vue", {
    globals: kpiGlobals,
    render: true,
    modules: {
      "~/utils/kpi-select": await import("../../utils/kpi-select"),
      "~~/shared/utils/rh-delta": await import("~~/shared/utils/rh-delta"),
    },
  });
  const pick = await loadSfc("app/components/rh/RhKpiPick.vue", {
    globals,
    render: true,
  });
  const meter = await loadSfc("app/components/rh/RhMeter.vue", {
    globals,
    render: true,
  });
  Tiles = await loadSfc("app/components/app/MilestoneTiles.vue", {
    globals,
    render: true,
    modules: { "~/utils/milestones": await import("../../utils/milestones") },
  });
  kit = (app) => {
    uiKit(app);
    app.component("RhDetailKpiStrip", strip);
    app.component("RhKpi", kpi);
    app.component("RhKpiPick", pick);
    app.component("RhMeter", meter);
    app.component("AppMilestonePanel", {
      props: ["track"],
      render: () => vue.h("div", { "data-detail-panel": "" }, "Panel"),
    });
  };
}, 30_000);

const withData = (key: MilestoneKey, value: number): MilestoneTrack =>
  buildTrack(key, [{ date: "2026-12-01", value }]);

function render(tracks: MilestoneTrack[], selected: MilestoneKey | null) {
  const picked: (MilestoneKey | null)[] = [];
  const root = mount(
    Tiles,
    () => ({
      tracks,
      projectId: "p1",
      selected,
      "onUpdate:selected": (key: MilestoneKey | null) => picked.push(key),
    }),
    kit,
  );
  return { root, picked };
}

const buttons = (root: ReturnType<typeof render>["root"]) =>
  findAll(root, (node) => node.tag === "button");

const tracks = [
  withData("clicks", 412),
  withData("impressions", 18640),
  buildTrack("top10", null),
  buildTrack("top1", null),
  withData("measures", 7),
];

describe("MilestoneTiles", () => {
  it("shows value, next level and what is missing per tile", () => {
    const text = textOf(render(tracks, null).root);
    expect(text).toContain("Klicks, 28 Tage 412 von 500 noch 88");
    expect(text).toContain(
      "Impressionen, 28 Tage 18.640 von 25.000 noch 6.360",
    );
    expect(text).toContain("Erledigte Maßnahmen 7 von 10 noch 3");
  });

  it("shows a dash and a link, no button, for a track without data", () => {
    const { root } = render(tracks, null);
    const text = textOf(root);
    expect(text).toContain("Keywords in Top 10 – Keywords hinzufügen");
    expect(text).toContain("Keywords auf Platz 1 – Keywords hinzufügen");
    const links = findAll(root, (node) => node.tag === "a").map(
      (link) => link.props.href,
    );
    expect(links).toEqual([
      "/project/p1/serp-tracking/keywords",
      "/project/p1/serp-tracking/keywords",
    ]);
    expect(buttons(root)).toHaveLength(3);
  });

  it("links a Search Console track without data to the connection", () => {
    const { root } = render(
      [buildTrack("clicks", null), buildTrack("impressions", null)],
      null,
    );
    expect(textOf(root)).toContain("Search Console verbinden");
    expect(
      findAll(root, (node) => node.tag === "a").map((link) => link.props.href),
    ).toEqual(["/project/p1/gsc-select", "/project/p1/gsc-select"]);
  });

  it("shows a dash and a progress link, no button, for a track waiting for data", () => {
    const { root } = render(
      [
        buildTrack("clicks", "pending"),
        buildTrack("impressions", []),
        buildTrack("top10", "pending"),
        buildTrack("top1", "pending"),
        withData("measures", 7),
      ],
      "clicks",
    );
    const text = textOf(root);
    expect(text).toContain("Klicks, 28 Tage – Erster Abruf läuft");
    expect(text).toContain("Keywords in Top 10 – Erste Messung läuft");
    expect(text).not.toContain("Search Console verbinden");
    expect(text).not.toContain("Keywords hinzufügen");
    expect(text).not.toContain("Panel");
    expect(
      findAll(root, (node) => node.tag === "a").map((link) => link.props.href),
    ).toEqual([
      "/project/p1/settings/search-console",
      "/project/p1/settings/search-console",
      "/project/p1/serp-tracking/keywords",
      "/project/p1/serp-tracking/keywords",
    ]);
    expect(buttons(root)).toHaveLength(1);
  });

  it("opens the panel of the selected tile only", () => {
    expect(textOf(render(tracks, "clicks").root)).toContain("Panel");
    expect(textOf(render(tracks, null).root)).not.toContain("Panel");
    const open = buttons(render(tracks, "clicks").root)[0]!;
    expect(open.props["aria-expanded"]).toBe(true);
  });

  it("selects a tile, and closes the open one when it is clicked again", () => {
    const closed = render(tracks, null);
    (buttons(closed.root)[1]!.props.onClick as () => void)();
    expect(closed.picked).toEqual(["impressions"]);

    const open = render(tracks, "clicks");
    (buttons(open.root)[0]!.props.onClick as () => void)();
    expect(open.picked).toEqual([null]);
  });

  it("opens no panel when no track has data", () => {
    const none = tracks.map((track) => buildTrack(track.key, null));
    const { root } = render(none, null);
    expect(textOf(root)).not.toContain("Panel");
    expect(buttons(root)).toHaveLength(0);
  });
});
