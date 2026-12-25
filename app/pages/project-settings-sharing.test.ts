/* Settings "Freigaben": the table with its ended links, its states, revoking,
   and the entry in the settings navigation. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { useProjectCapabilities } from "../composables/useProjectCapabilities";
import { useProjectList } from "../composables/useProjectData";
import { germanT } from "../test/locale-t";
import { loadSfc, vue as sfcVue } from "../test/load-sfc";
import { click, findAll, mount, settle, textOf } from "../test/mount";
import { lockedReasonKey } from "../utils/locked-reason";
import * as shareUtils from "../utils/share-links";
import * as detailFormat from "../../shared/utils/detail-format";
import type { ProjectRole } from "../../shared/utils/project-capabilities";
import type { ShareLink } from "../../shared/types/share";

afterEach(() => vi.unstubAllGlobals());

const link = (over: Partial<ShareLink>): ShareLink => ({
  cuid: "a",
  view: "serp_keyword",
  areas: null,
  targetLabel: "seo agentur",
  targetId: "k1",
  periodDays: 90,
  locale: "de",
  status: "active",
  createdAt: "2026-12-01T10:00:00.000Z",
  expiresAt: null,
  lastAccessedAt: null,
  ...over,
});

const LINKS = [
  link({}),
  link({
    cuid: "b",
    view: "serp_overview",
    targetId: null,
    targetLabel: null,
  }),
  link({ cuid: "c", status: "revoked", targetLabel: "alt" }),
  link({ cuid: "d", status: "expired", targetLabel: "uralt" }),
];

const slotTo = (tag: string) =>
  sfcVue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        sfcVue.h(tag, slots.default?.()),
  });

const NuxtLink = sfcVue.defineComponent({
  props: ["to"],
  setup:
    (props, { slots }) =>
    () =>
      sfcVue.h("a", { href: props.to }, slots.default?.()),
});

function stubProject(role: ProjectRole | undefined) {
  vi.stubGlobal("useRoute", () => ({ params: { project: "p" }, query: {} }));
  vi.stubGlobal("useRequestHeaders", () => ({}));
  return {
    data: vue.ref({
      projects: [{ id: "p", name: "Shop", ownerName: "Olivia", role }],
    }),
  };
}

async function mountPage(
  role: ProjectRole | undefined,
  load: () => ShareLink[] = () => LINKS,
) {
  const projects = stubProject(role);
  const asked: (ShareLink | null)[] = [];
  const data = vue.ref<{ links: ShareLink[] } | null>(null);
  const status = vue.ref("pending");
  let fetched = 0;
  const refresh = async () => {
    fetched += 1;
    try {
      data.value = { links: load() };
      status.value = "success";
    } catch {
      status.value = "error";
    }
  };
  vi.stubGlobal("useAsyncData", (key: string) => {
    if (!key.startsWith("share-links")) return projects;
    void refresh();
    return { data, status, refresh };
  });
  const globals = {
    definePageMeta: () => {},
    useRoute: () => ({ params: { project: "p" }, query: {} }),
    useLocalePath: () => (to: string) => to,
    useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
    useAsyncData: (...args: [string]) =>
      (
        globalThis as unknown as { useAsyncData: (key: string) => unknown }
      ).useAsyncData(...args),
    useReturnFocus: () => {},
    computed: sfcVue.computed,
    ref: sfcVue.ref,
  };
  const modules = {
    "~/composables/useProjectCapabilities": { useProjectCapabilities },
    "~/composables/useProjectData": { useProjectList },
    "~/utils/share-links": shareUtils,
    "~/utils/locked-reason": { lockedReasonKey },
    "~~/shared/utils/detail-format": detailFormat,
  };
  const loadPart = (path: string) =>
    loadSfc(path, { modules, globals, render: true });
  const writeOnly = await loadPart("app/components/app/WriteOnlyPage.vue");
  const page = await loadPart(
    "app/pages/project/[project]/settings/sharing.vue",
  );
  const host = sfcVue.defineComponent({
    render: () =>
      sfcVue.h(sfcVue.Suspense, null, { default: () => sfcVue.h(page) }),
  });
  const root = mount(
    host,
    () => ({}),
    (app) => {
      app.config.warnHandler = () => {};
      app.component("AppWriteOnlyPage", writeOnly as never);
      app.component(
        "AppShareRevokeDialog",
        sfcVue.defineComponent({
          props: { link: { type: Object, default: null } },
          emits: ["revoked", "close"],
          setup(props, { emit }) {
            return () => {
              const link = props.link as ShareLink | null;
              asked.push(link);
              return link
                ? sfcVue.h(
                    "button",
                    { onClick: () => emit("revoked", link.cuid) },
                    "Bestätigen",
                  )
                : null;
            };
          },
        }),
      );
      app.component(
        "AppShareDialog",
        sfcVue.defineComponent({
          props: { open: Boolean, view: { type: String, default: "" } },
          emits: ["changed"],
          setup:
            (props, { emit }) =>
            () =>
              props.open
                ? sfcVue.h(
                    "button",
                    { onClick: () => emit("changed") },
                    `Erzeugen ${props.view}`,
                  )
                : null,
        }),
      );
      app.component(
        "AppEmptyState",
        sfcVue.defineComponent({
          props: { title: { type: String, required: true } },
          setup: (props) => () => sfcVue.h("p", props.title),
        }),
      );
      app.component("RhCard", slotTo("div"));
      app.component("RhButton", slotTo("button"));
      app.component("AppTableScroll", slotTo("div"));
      app.component("NuxtLink", NuxtLink);
      app.component("Icon", { render: () => null });
    },
  );
  await settle();
  const all = (tag: string) => findAll(root, (node) => node.tag === tag);
  return {
    root,
    asked,
    all,
    text: () => textOf(root),
    fetched: () => fetched,
  };
}

describe("settings/sharing", () => {
  it("lists open links and keeps ended ones collapsed", async () => {
    const page = await mountPage("owner");
    const [ended] = page.all("details");
    expect(textOf(findAll(ended!, (n) => n.tag === "summary")[0]!)).toBe(
      "Beendet (2)",
    );
    expect(ended!.props.open).toBeUndefined();
    expect(textOf(ended!)).toContain("widerrufen");
    expect(textOf(ended!)).toContain("abgelaufen");
    expect(textOf(ended!)).not.toContain("seo agentur");
    expect(page.all("a").map((node) => node.props.href)).toEqual([
      "/project/p/serp-tracking/rankings/k1",
      "/project/p/serp-tracking",
      "/project/p/serp-tracking/rankings/k1",
      "/project/p/serp-tracking/rankings/k1",
    ]);
    /* "Projekt teilen" and one revoke per open link. */
    expect(page.all("button")).toHaveLength(3);
    expect(page.text()).toContain("ohne Ablauf");
    expect(page.text()).toContain("noch nie");
  });

  it("revokes through the question and reads the list again", async () => {
    const page = await mountPage("owner");
    const [, first] = page.all("button");
    expect(first!.props["aria-label"]).toContain("seo agentur");
    (first!.props.onClick as () => void)();
    await settle();
    expect(page.asked.at(-1)?.cuid).toBe("a");
    const confirm = page.all("button").find((n) => textOf(n) === "Bestätigen");
    (confirm!.props.onClick as () => void)();
    await settle();
    expect(page.fetched()).toBe(2);
  });

  it("names a project link with its areas", async () => {
    const page = await mountPage("owner", () => [
      link({
        view: "project",
        areas: ["search_performance", "serp_tracking", "onpage"],
        targetId: null,
        targetLabel: null,
      }),
    ]);
    expect(textOf(page.all("th")[0]!)).toBe("Inhalt");
    const [name] = page.all("a");
    expect([textOf(name!), name!.props.href]).toEqual([
      "Projekt",
      "/project/p",
    ]);
    expect(page.text()).toContain(
      "SERP Tracking, OnPage, Search Performance · Deutsch",
    );
  });

  it("shares the project and reads the list again", async () => {
    const page = await mountPage("owner", () => []);
    const press = async (label: string) => {
      click(page.root, label);
      await settle();
    };
    await press("Projekt teilen");
    await press("Erzeugen project");
    expect(page.fetched()).toBe(2);
  });

  it("has an empty state", async () => {
    const page = await mountPage(undefined, () => []);
    expect(page.text()).toContain("Projekt teilen");
    expect(page.text()).toContain("Keine offenen Links");
    expect(page.all("table")).toHaveLength(0);
  });

  it("has an error state with a retry", async () => {
    const page = await mountPage("owner", () => {
      throw new Error("down");
    });
    expect(page.text()).toContain("Die Links konnten nicht geladen werden.");
    expect(page.text()).toContain("Erneut versuchen");
  });

  it.each(["editor", "viewer"] as const)("is locked for %s", async (role) => {
    const page = await mountPage(role);
    expect(page.text()).toContain("Das kann nur der Besitzer.");
    expect(page.text()).not.toContain("seo agentur");
    expect(page.text()).not.toContain("Projekt teilen");
  });
});

describe("settings navigation", () => {
  async function layout(
    role: ProjectRole | undefined,
    { visible = true, query = {} as Record<string, string> } = {},
  ) {
    const projects = stubProject(role);
    vi.stubGlobal("useAsyncData", () => projects);
    const globals = {
      definePageMeta: () => {},
      useRoute: () => ({
        params: { project: "p" },
        path: "/project/p/settings",
        query,
      }),
      useLocalePath: () => (to: string) => to,
      useI18n: () => ({ t: germanT }),
      useProjectSyncOverview: async () => ({
        data: vue.ref({ property: null }),
      }),
      computed: sfcVue.computed,
    };
    const page = await loadSfc("app/pages/project/[project]/settings.vue", {
      modules: {
        "~/composables/useBingStatus": {
          useBingStatus: () => ({ data: vue.ref(null) }),
          bingNavDot: () => null,
          searchPerformanceDot: () => null,
        },
        "~/composables/useProjectCapabilities": { useProjectCapabilities },
        "~/composables/useAnalyticsAccess": {
          useAnalyticsAccess: () => ({ visible: vue.ref(visible) }),
        },
        "~/utils/project-syncs-state": { syncNavDot: () => null },
      },
      globals,
      render: true,
    });
    const host = sfcVue.defineComponent({
      render: () =>
        sfcVue.h(sfcVue.Suspense, null, { default: () => sfcVue.h(page) }),
    });
    const root = mount(
      host,
      () => ({}),
      (app) => {
        app.config.warnHandler = () => {};
        app.component("NuxtLink", NuxtLink);
        app.component("NuxtPage", { render: () => null });
        app.component("AppPrototypePageHeader", { render: () => null });
      },
    );
    await settle();
    return root;
  }
  const entries = async (
    role: ProjectRole | undefined,
    options?: { visible?: boolean },
  ) =>
    findAll(await layout(role, options), (node) => node.tag === "a").map(
      textOf,
    );

  it("has Freigaben before Projekt for the owner", async () => {
    expect((await entries("owner")).slice(-3)).toEqual([
      "Mitglieder",
      "Freigaben",
      "Projekt",
    ]);
    /* Teams off: no members, the links stay. */
    expect((await entries(undefined)).slice(-3)).toEqual([
      "Kosten",
      "Freigaben",
      "Projekt",
    ]);
  });

  it.each(["editor", "viewer"] as const)("has none for %s", async (role) => {
    expect(await entries(role)).not.toContain("Freigaben");
  });

  it("has Analytics only where the analytics areas are shown", async () => {
    expect(await entries("owner")).toContain("Analytics");
    expect(await entries("owner", { visible: false })).not.toContain(
      "Analytics",
    );
  });

  it("says why a sign-in that was turned away connected nothing", async () => {
    const said = "Analytics lässt sich im geschlossenen Test nicht verbinden.";
    const turnedAway = await layout("owner", {
      visible: false,
      query: { ga: "disabled" },
    });

    expect(textOf(turnedAway)).toContain(said);
    expect(textOf(await layout("owner"))).not.toContain(said);
  });
});
