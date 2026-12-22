/* The property switcher as a reader meets it: groups, roles and the check. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { loadSfc, vue } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";
import { findAll, mount, textOf, type TestNode } from "../../test/mount";
import * as groups from "../../utils/property-groups";
import * as format from "../../utils/prototype-format";
import type { ProjectSummary } from "../../composables/useProjectData";

afterEach(() => vi.unstubAllGlobals());

const project = (
  id: string,
  extra: Partial<ProjectSummary> = {},
): ProjectSummary => ({
  id,
  name: id,
  domain: `https://${id}.de/`,
  clicks: 0,
  impressions: 0,
  avgPosition: 0,
  avgCtr: 0,
  verifiedAt: "2026-01-01",
  ...extra,
});

/* Draws its slot in a tag of the same name, attributes included. */
const box = (tag: string) =>
  vue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        vue.h(tag, slots.default?.()),
  });

async function render(projects: ProjectSummary[], inProject = true) {
  const component = await loadSfc("app/components/app/AppSidebar.vue", {
    modules: {
      "~/composables/useAppNav": { isNavGroupOpen: () => false },
      "~/utils/property-groups": groups,
      "~/utils/prototype-format": format,
    },
    globals: {
      ref: vue.ref,
      computed: vue.computed,
      watch: vue.watch,
      useId: () => "id",
      useRoute: () => ({ path: "/project/b" }),
      useLocalePath: () => (to: string) => to,
      useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
      useProjectData: async () => ({ projects: vue.ref(projects) }),
      useAppNav: () => ({
        projectId: vue.ref(inProject ? "b" : undefined),
        inProject: vue.ref(inProject),
        projectNav: vue.ref([]),
        globalNav: vue.ref([]),
        adminNav: vue.ref(null),
        isActive: () => false,
        currentGroupKey: vue.ref(null),
      }),
      useOnpageEventCount: () => vue.ref(null),
      useRecommendationCount: () => vue.ref(null),
      useMeasureCount: () => vue.ref(null),
    },
    render: true,
  });
  /* `useProjectData` is awaited, so the component needs a boundary. */
  const root = mount(
    vue.defineComponent({
      setup: () => () =>
        vue.h(vue.Suspense, null, { default: () => vue.h(component) }),
    }),
    () => ({}),
    (app) => {
      app.component("Icon", {
        props: ["name"],
        setup: (props: { name?: string }) => () => vue.h(String(props.name)),
      });
      app.component("NuxtLink", box("a"));
      for (const name of [
        "DropdownMenu",
        "DropdownMenuTrigger",
        "DropdownMenuContent",
        "DropdownMenuGroup",
        "DropdownMenuLabel",
        "DropdownMenuItem",
        "DropdownMenuSeparator",
      ]) {
        app.component(name, box(name));
      }
    },
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  return root;
}

const tags = (from: TestNode, tag: string) =>
  findAll(from, (entry) => entry.tag === tag);

const menu = (root: TestNode) =>
  tags(root, "DropdownMenuGroup").map((group) => ({
    title: textOf(tags(group, "DropdownMenuLabel")[0]!),
    items: tags(group, "DropdownMenuItem").map(
      (item) =>
        textOf(item) + (tags(item, "lucide:check").length ? " (Haken)" : ""),
    ),
  }));

describe("AppSidebar property switcher", () => {
  it("groups by owner with the role, checking the current property", async () => {
    const root = await render([
      project("a", { role: "owner", ownerName: "Ich", ownerKey: "owner-1" }),
      project("b", {
        role: "editor",
        ownerName: "Alex",
        ownerKey: "owner-2",
      }),
      project("c", { role: "viewer", ownerName: "Alex", ownerKey: "owner-3" }),
    ]);

    expect(menu(root)).toEqual([
      { title: "Meine Properties", items: ["a.de"] },
      { title: "Geteilt von Alex", items: ["b.de Bearbeiter (Haken)"] },
      { title: "Geteilt von Alex", items: ["c.de Leser"] },
    ]);
  });

  it("does not fade the current property, although it is not a link", async () => {
    const root = await render([project("a"), project("b")]);
    const [current] = findAll(
      root,
      (node) => node.props["aria-current"] === "page",
    );

    expect(current!.props.class).toContain("data-[disabled]:opacity-100");
  });

  it("stays one list while teams are off", async () => {
    const root = await render([project("a"), project("b")]);

    expect(menu(root)).toEqual([
      { title: "Properties", items: ["b.de (Haken)", "a.de"] },
    ]);
  });

  it("is not there outside a property", async () => {
    const root = await render([project("a")], false);

    expect(tags(root, "DropdownMenu")).toEqual([]);
  });
});
