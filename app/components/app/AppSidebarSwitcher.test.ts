/* The property switcher as a reader meets it: groups, roles and the check. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { loadSfc, vue } from "../../test/load-sfc";
import { germanT } from "../../test/locale-t";
import { findAll, mount, textOf, type TestNode } from "../../test/mount";
import * as groups from "../../utils/property-groups";
import * as format from "../../utils/prototype-format";
import * as teamUtils from "../../utils/teams";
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

async function render(
  projects: ProjectSummary[],
  inProject = true,
  teams: teamUtils.Team[] = [],
  chosen: string | null = null,
  legal = { legalImprintUrl: "", legalPrivacyUrl: "" },
) {
  const legalLinks = await loadSfc("app/components/app/LegalLinks.vue", {
    globals: {
      useI18n: () => ({ t: germanT }),
      useRuntimeConfig: () => ({ public: legal }),
    },
    render: true,
  });
  const component = await loadSfc("app/components/app/AppSidebar.vue", {
    modules: {
      "~/composables/useAppNav": { isNavGroupOpen: () => false },
      "~/composables/useTeams": {
        useTeams: () => ({
          ready: Promise.resolve(),
          teams: vue.ref(teams),
          selected: vue.ref(teams.find((team) => team.cuid === chosen) ?? null),
        }),
      },
      "~/utils/teams": teamUtils,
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
      app.component("AppLegalLinks", legalLinks);
      for (const name of [
        "DropdownMenu",
        "DropdownMenuTrigger",
        "DropdownMenuContent",
        "DropdownMenuGroup",
        "DropdownMenuLabel",
        "DropdownMenuItem",
        "DropdownMenuSeparator",
        "AppTeamSwitcher",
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
      { title: "Geteilt von Alex · Bearbeiter", items: ["b.de (Haken)"] },
      { title: "Geteilt von Alex · Leser", items: ["c.de"] },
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

  it("says each row's role where a group's roles differ", async () => {
    const root = await render([
      project("a", { role: "owner", ownerName: "Ich", ownerKey: "owner-1" }),
      project("b", {
        role: "editor",
        ownerName: "Alex",
        ownerKey: "owner-2",
      }),
      project("c", { role: "viewer", ownerName: "Alex", ownerKey: "owner-2" }),
    ]);

    expect(menu(root)[1]).toEqual({
      title: "Geteilt von Alex",
      items: ["b.de Bearbeiter (Haken)", "c.de Leser"],
    });
  });

  it("never cuts a long domain off", async () => {
    const domain = "property-10.example-with-a-very-long-name.de";
    const root = await render([project("b", { domain: `https://${domain}/` })]);
    const [row] = findAll(
      root,
      (node) => node.tag === "span" && textOf(node) === domain,
    ).slice(-1);

    expect(row!.props.class).toContain("wrap-anywhere");
    expect(row!.props.class).not.toContain("truncate");
  });

  const north: teamUtils.Team = {
    cuid: "n",
    name: "Studio Nord",
    role: "viewer",
    ownerName: "Alex",
    memberCount: 2,
    propertyCount: 1,
  };
  const inTeam = { cuid: "n", name: "Studio Nord" };
  const teamProjects = () => [
    project("a", { role: "viewer", ownerName: "Alex", team: inTeam }),
    project("b", { role: "owner", ownerName: "Ich", team: null }),
  ];

  it("lists the chosen team's properties only, its role in the heading", async () => {
    const root = await render(teamProjects(), true, [north], "n");

    expect(menu(root)).toEqual([
      { title: "Studio Nord · Leser", items: ["a.de"] },
    ]);
    /* The property the page is about stays named, though it is not listed. */
    expect(textOf(tags(root, "button")[0]!)).toContain("b.de");
    expect(textOf(root)).toContain("1 Property");
  });

  it("draws the team switcher only for somebody in a team", async () => {
    const without = await render(teamProjects());
    const within = await render(teamProjects(), true, [north]);

    expect(tags(without, "AppTeamSwitcher")).toEqual([]);
    expect(tags(within, "AppTeamSwitcher")).toHaveLength(1);
    expect(menu(within).map((group) => group.title)).toEqual([
      "Meine Properties",
      "Geteilt von Alex · Leser",
    ]);
  });

  it("links the configured legal pages at its foot, and none otherwise", async () => {
    const hrefs = (root: TestNode) =>
      tags(root, "a")
        .map((link) => link.props.href)
        .filter(Boolean);
    const linked = await render([project("a")], false, [], null, {
      legalImprintUrl: "https://example.com/imprint",
      legalPrivacyUrl: "https://example.com/privacy",
    });

    expect(hrefs(linked)).toEqual([
      "https://example.com/imprint",
      "https://example.com/privacy",
    ]);
    expect(hrefs(await render([project("a")], false))).toEqual([]);
  });
});
