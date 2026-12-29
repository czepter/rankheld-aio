/* Dashboard, header notifications, and global search must stay within the
   chosen team and never leak another team's properties, counts, or events. */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MaybeRefOrGetter } from "vue";

import type { ProjectSummary } from "../composables/useProjectData";
import { germanT } from "../test/locale-t";
import { loadSfc, vue as sfcVue } from "../test/load-sfc";
import { click, mount, textOf, vModelText } from "../test/mount";
import * as globalSearch from "../utils/global-search";
import * as gscOauthNotice from "../utils/gsc-oauth-notice";
import * as inbox from "../utils/inbox";
import * as openCreatedProject from "../utils/open-created-project";
import * as popoverFocus from "../utils/popover-focus";
import * as projectPagePaths from "../utils/project-page-paths";
import * as propertyCard from "../utils/property-card";
import * as prototypeFormat from "../utils/prototype-format";
import * as sectionState from "../utils/section-state";
import * as teamUtils from "../utils/teams";
import * as localeTag from "../../shared/utils/locale-tag";
import * as projectSearchTypes from "../../shared/types/project-search";

afterEach(() => vi.unstubAllGlobals());

const settle = async () => {
  for (let i = 0; i < 10; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

const VUE_GLOBALS = {
  ref: sfcVue.ref,
  shallowRef: sfcVue.shallowRef,
  computed: sfcVue.computed,
  watch: sfcVue.watch,
  onMounted: sfcVue.onMounted,
  nextTick: sfcVue.nextTick,
  useId: sfcVue.useId,
};

const TEAM_CZEPTER: teamUtils.Team = {
  cuid: "team-czepter",
  name: "czepter",
  role: "owner",
  ownerName: "Christian",
  memberCount: 1,
  propertyCount: 2,
};

const TEAM_50MM: teamUtils.Team = {
  cuid: "team-50mm",
  name: "50mm-freunde",
  role: "owner",
  ownerName: "Christian",
  memberCount: 2,
  propertyCount: 1,
};

const PROJECTS: ProjectSummary[] = [
  {
    id: "p-czepter",
    name: "czepter.de",
    domain: "https://czepter.de",
    clicks: 1,
    impressions: 10,
    avgPosition: 5,
    avgCtr: 0.1,
    verifiedAt: "2026-01-01T00:00:00Z",
    lastSyncAt: "2026-12-28T07:00:00Z",
    card: {
      dailyClicks: [0, 1],
      clicks28: 1,
      clicksPrevious28: null,
      keywords: 0,
      pages: 14,
      competitors: 0,
    },
    role: "owner",
    ownerName: "Christian",
    ownerKey: "owner-1",
    team: { cuid: "team-czepter", name: "czepter" },
  },
  {
    id: "p-50mm",
    name: "50mm freunde",
    domain: "https://50mm-freunde.de",
    clicks: 120,
    impressions: 1000,
    avgPosition: 4,
    avgCtr: 0.12,
    verifiedAt: "2026-01-01T00:00:00Z",
    lastSyncAt: "2026-12-28T07:00:00Z",
    card: {
      dailyClicks: [50, 70],
      clicks28: 120,
      clicksPrevious28: 100,
      keywords: 26,
      pages: 163,
      competitors: 2,
    },
    role: "owner",
    ownerName: "Christian",
    ownerKey: "owner-1",
    team: { cuid: "team-50mm", name: "50mm-freunde" },
  },
];

const passThrough = (tag?: string) =>
  sfcVue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        tag ? sfcVue.h(tag, slots.default?.()) : slots.default?.(),
  });

/** Minimal reactive-key useAsyncData stand-in that re-executes on key change. */
function makeUseAsyncData() {
  return (
    keyOrRef: string | { value: string },
    handler: () => Promise<unknown>,
    options?: { default?: () => unknown },
  ) => {
    const data = sfcVue.ref<unknown>(
      options?.default ? options.default() : null,
    );
    const status = sfcVue.ref<sectionState.SectionStatus>("pending");
    let seq = 0;

    const run = async () => {
      const current = ++seq;
      status.value = "pending";
      try {
        const result = await handler();
        if (current !== seq) return;
        data.value = result;
        status.value = "success";
      } catch {
        if (current === seq) status.value = "error";
      }
    };

    const done = run();
    if (sfcVue.isRef(keyOrRef)) {
      sfcVue.watch(keyOrRef, () => {
        void run();
      });
    }

    const handle = { data, status, refresh: run };
    const promise = done.then(() => handle);
    return Object.assign(promise, handle);
  };
}

describe("dashboard team scoping", () => {
  it("fetches usage and activity for the chosen team and refetches when switching teams", async () => {
    const selected = sfcVue.ref<teamUtils.Team | null>(TEAM_CZEPTER);
    const calls: Array<{ url: string; query?: Record<string, unknown> }> = [];
    const $fetch = vi.fn(
      async (url: string, options?: { query?: Record<string, unknown> }) => {
        calls.push({ url, query: options?.query });
        const team = options?.query?.team;
        if (url === "/api/projects") {
          return {
            projects: team
              ? PROJECTS.filter((p) => p.team?.cuid === team)
              : PROJECTS,
          };
        }
        if (url === "/api/user/usage") {
          if (team === "team-czepter") return { trackedKeywords: 0, pages: 14 };
          if (team === "team-50mm") return { trackedKeywords: 26, pages: 163 };
          return { trackedKeywords: 26, pages: 177 };
        }
        if (url === "/api/user/activity") {
          if (team === "team-czepter") {
            return {
              items: [
                {
                  at: "2026-12-28T07:00:00.000Z",
                  project: { id: "p-czepter", name: "czepter.de" },
                  area: "search-console",
                  what: "Daten aktualisiert",
                },
              ],
            };
          }
          return {
            items: [
              {
                at: "2026-12-28T07:00:00.000Z",
                project: { id: "p-50mm", name: "50mm freunde" },
                area: "serp",
                what: "Rankings aktualisiert",
              },
            ],
          };
        }
        throw new Error(`unexpected fetch: ${url}`);
      },
    );

    const useAsyncData = makeUseAsyncData();
    const useProjectList = (
      teamCuid?: MaybeRefOrGetter<string | null | undefined>,
    ) => {
      const resolved = sfcVue.computed(() => sfcVue.toValue(teamCuid) || null);
      const key = sfcVue.computed(() =>
        resolved.value ? `projects:team:${resolved.value}` : "projects",
      );
      return useAsyncData(
        key,
        () =>
          $fetch(
            "/api/projects",
            resolved.value ? { query: { team: resolved.value } } : undefined,
          ),
        { default: () => ({ projects: [] }) },
      );
    };

    const Page = await loadSfc("app/pages/dashboard.vue", {
      render: true,
      modules: {
        vue: { ...sfcVue, vModelText },
        "~/composables/useProjectData": {
          PROJECTS_DATA_KEY: "projects",
          useProjectList,
        },
        "~/composables/useTeams": {
          useTeams: () => ({
            ready: Promise.resolve(),
            selected,
            teams: sfcVue.computed(() => [TEAM_CZEPTER, TEAM_50MM]),
          }),
        },
        "~/utils/teams": teamUtils,
        "~/utils/open-created-project": openCreatedProject,
        "~/utils/prototype-format": prototypeFormat,
        "~/utils/property-card": propertyCard,
        "~~/shared/utils/locale-tag": localeTag,
        "~/utils/section-state": sectionState,
        "~/utils/gsc-oauth-notice": gscOauthNotice,
      },
      globals: {
        ...VUE_GLOBALS,
        definePageMeta: () => {},
        useI18n: () => ({ t: germanT, locale: sfcVue.ref("de") }),
        useLocalePath: () => (path: string) => path,
        useRoute: () => ({ query: {} }),
        useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
        useNuxtApp: () => ({ $toast: { error: vi.fn() } }),
        useAsyncData,
        refreshNuxtData: vi.fn(),
        navigateTo: vi.fn(),
        $fetch,
      },
    });

    const RhRow = sfcVue.defineComponent({
      props: { primary: String, secondary: String, value: String },
      setup:
        (props, { slots }) =>
        () =>
          sfcVue.h("div", { "data-row": "" }, [
            props.primary,
            "|",
            props.secondary,
            "|",
            props.value,
            slots.chip?.(),
          ]),
    });

    const host = sfcVue.defineComponent({
      render: () =>
        sfcVue.h(sfcVue.Suspense, null, { default: () => sfcVue.h(Page) }),
    });

    const root = mount(
      host,
      () => ({}),
      (app) => {
        app.config.globalProperties.$t = germanT as never;
        const stubs: Record<string, unknown> = {
          RhPageHeader: sfcVue.defineComponent({
            props: { title: String },
            setup:
              (props, { slots }) =>
              () =>
                sfcVue.h("header", [props.title, slots.actions?.()]),
          }),
          RhChip: passThrough("span"),
          RhSearchField: { render: () => null },
          RhButton: passThrough("button"),
          RhCard: passThrough("div"),
          RhSparkline: { render: () => null },
          RhRowList: sfcVue.defineComponent({
            props: { title: String },
            setup:
              (props, { slots }) =>
              () =>
                sfcVue.h("section", [props.title, slots.default?.()]),
          }),
          RhRow,
          AppCapabilityGate: passThrough(),
          NuxtLink: passThrough("a"),
          Icon: { render: () => null },
          Dialog: { render: () => null },
          DialogContent: passThrough("div"),
          DialogHeader: passThrough("div"),
          DialogTitle: passThrough("h2"),
          DialogDescription: passThrough("p"),
          DialogFooter: passThrough("div"),
          Label: passThrough("label"),
          Input: { render: () => null },
          Button: passThrough("button"),
        };
        for (const [name, comp] of Object.entries(stubs)) {
          app.component(name, comp as never);
        }
      },
    );
    await settle();

    expect(calls).toEqual([
      { url: "/api/projects", query: { team: "team-czepter" } },
      { url: "/api/user/usage", query: { team: "team-czepter" } },
      { url: "/api/user/activity", query: { team: "team-czepter" } },
    ]);
    const czepterText = textOf(root);
    expect(czepterText).toContain("czepter.de");
    expect(czepterText).toContain("In Team czepter");
    expect(czepterText).not.toContain("50mm freunde");
    expect(czepterText).not.toContain("50mm-freunde.de");

    /* Switching to "All properties" drops the team query and restores the global scope label. */
    selected.value = null;
    await settle();

    expect(calls.slice(3)).toEqual([
      { url: "/api/projects", query: undefined },
      { url: "/api/user/usage", query: undefined },
      { url: "/api/user/activity", query: undefined },
    ]);
    const allText = textOf(root);
    expect(allText).toContain("Über alle Properties");
    expect(allText).toContain("50mm freunde");
  });
});

describe("AppGlobalSearch team scoping", () => {
  it("lists only properties belonging to the selected team via server-side ?team= filtering", async () => {
    const selected = sfcVue.ref<teamUtils.Team | null>(TEAM_CZEPTER);
    const searchCalls: Array<{ url: string; query?: Record<string, unknown> }> =
      [];
    const $fetch = vi.fn(
      async (url: string, options?: { query?: Record<string, unknown> }) => {
        searchCalls.push({ url, query: options?.query });
        const team = options?.query?.team;
        if (url === "/api/projects") {
          return {
            projects: team
              ? PROJECTS.filter((p) => p.team?.cuid === team)
              : PROJECTS,
          };
        }
        return { keywords: [], pages: [] };
      },
    );
    const useAsyncData = makeUseAsyncData();
    const useProjectList = (
      teamCuid?: MaybeRefOrGetter<string | null | undefined>,
    ) => {
      const resolved = sfcVue.computed(() => sfcVue.toValue(teamCuid) || null);
      const key = sfcVue.computed(() =>
        resolved.value ? `projects:team:${resolved.value}` : "projects",
      );
      return useAsyncData(
        key,
        () =>
          $fetch(
            "/api/projects",
            resolved.value ? { query: { team: resolved.value } } : undefined,
          ),
        { default: () => ({ projects: [] }) },
      );
    };

    const Component = await loadSfc("app/components/app/AppGlobalSearch.vue", {
      render: true,
      modules: {
        vue: { ...sfcVue, vModelText },
        "@vueuse/core": { useEventListener: vi.fn() },
        "reka-ui": {
          DialogRoot: sfcVue.defineComponent({
            props: { open: Boolean },
            setup:
              (_props, { slots }) =>
              () =>
                sfcVue.h("div", slots.default?.()),
          }),
          DialogPortal: passThrough(),
          DialogOverlay: { render: () => null },
          DialogContent: passThrough("div"),
          DialogTitle: passThrough("h2"),
        },
        "~/composables/useProjectData": { useProjectList },
        "~/composables/useTeams": {
          useTeams: () => ({
            ready: Promise.resolve(),
            selected,
            teams: sfcVue.computed(() => [TEAM_CZEPTER, TEAM_50MM]),
          }),
        },
        "~/utils/global-search": globalSearch,
        "~/utils/project-page-paths": projectPagePaths,
        "~/utils/prototype-format": prototypeFormat,
        "~/utils/section-state": sectionState,
        "~/utils/teams": teamUtils,
        "~~/shared/types/project-search": projectSearchTypes,
      },
      globals: {
        ...VUE_GLOBALS,
        useRoute: () => ({ fullPath: "/dashboard" }),
        useLocalePath: () => (path: string) => path,
        useI18n: () => ({ t: germanT }),
        useAppNav: () => ({
          projectId: sfcVue.ref(null),
          inProject: sfcVue.ref(false),
          projectNav: sfcVue.ref([]),
          globalNav: sfcVue.ref([]),
          adminNav: sfcVue.ref(null),
        }),
        navigateTo: vi.fn(),
        $fetch,
      },
    });

    const host = sfcVue.defineComponent({
      render: () =>
        sfcVue.h(sfcVue.Suspense, null, { default: () => sfcVue.h(Component) }),
    });

    const root = mount(
      host,
      () => ({}),
      (app) => {
        app.config.globalProperties.$t = germanT as never;
        app.component("Icon", { render: () => null });
      },
    );
    await settle();

    const czepterText = textOf(root);
    expect(searchCalls).toEqual([
      { url: "/api/projects", query: { team: "team-czepter" } },
    ]);
    expect(czepterText).toContain("czepter.de");
    expect(czepterText).not.toContain("50mm-freunde.de");
    expect(czepterText).not.toContain("50mm freunde");

    selected.value = null;
    await settle();

    expect(searchCalls).toEqual([
      { url: "/api/projects", query: { team: "team-czepter" } },
      { url: "/api/projects", query: undefined },
    ]);
    const allText = textOf(root);
    expect(allText).toContain("czepter.de");
    expect(allText).toContain("50mm-freunde.de");
  });
});

describe("AppNotifications team scoping", () => {
  it("requests notifications for the selected team when opened and reloads on team change", async () => {
    const selected = sfcVue.ref<teamUtils.Team | null>(TEAM_CZEPTER);
    const calls: Array<{ url: string; query?: Record<string, unknown> }> = [];
    const $fetch = vi.fn(
      async (url: string, options?: { query?: Record<string, unknown> }) => {
        calls.push({ url, query: options?.query });
        if (options?.query?.team === "team-czepter") {
          return {
            items: [
              {
                kind: "sync-error",
                project: { id: "p-czepter", name: "czepter.de" },
                at: "2026-12-28T07:00:00.000Z",
                count: 1,
              },
            ],
            more: false,
          };
        }
        return {
          items: [
            {
              kind: "serp-failed",
              project: { id: "p-50mm", name: "50mm freunde" },
              at: "2026-12-28T07:00:00.000Z",
              count: 2,
            },
          ],
          more: false,
        };
      },
    );

    const Component = await loadSfc("app/components/app/AppNotifications.vue", {
      render: true,
      modules: {
        vue: { ...sfcVue, vModelText },
        "~/composables/useTeams": {
          useTeams: () => ({
            ready: Promise.resolve(),
            selected,
            teams: sfcVue.computed(() => [TEAM_CZEPTER, TEAM_50MM]),
          }),
        },
        "~/utils/inbox": inbox,
        "~/utils/popover-focus": popoverFocus,
        "~/utils/section-state": sectionState,
      },
      globals: {
        ...VUE_GLOBALS,
        useLocalePath: () => (path: string) => path,
        useRoute: () => ({ fullPath: "/dashboard" }),
        useI18n: () => ({ locale: sfcVue.ref("de") }),
        $fetch,
      },
    });

    const Popover = sfcVue.defineComponent({
      props: { open: Boolean },
      emits: ["update:open"],
      setup:
        (props, { emit, slots }) =>
        () =>
          sfcVue.h("div", [
            sfcVue.h(
              "button",
              {
                onClick: () => emit("update:open", !props.open),
              },
              "toggle",
            ),
            ...(slots.default?.() ?? []),
          ]),
    });

    const root = mount(
      Component,
      () => ({}),
      (app) => {
        app.config.globalProperties.$t = germanT as never;
        const stubs: Record<string, unknown> = {
          Popover,
          PopoverTrigger: passThrough("span"),
          PopoverContent: passThrough("div"),
          NuxtLink: passThrough("a"),
          Icon: { render: () => null },
        };
        for (const [name, comp] of Object.entries(stubs)) {
          app.component(name, comp as never);
        }
      },
    );
    await settle();

    click(root, "toggle");
    await settle();

    expect(calls).toEqual([
      { url: "/api/user/notifications", query: { team: "team-czepter" } },
    ]);
    expect(textOf(root)).toContain("czepter.de");
    expect(textOf(root)).not.toContain("50mm freunde");

    selected.value = TEAM_50MM;
    await settle();

    expect(calls).toEqual([
      { url: "/api/user/notifications", query: { team: "team-czepter" } },
      { url: "/api/user/notifications", query: { team: "team-50mm" } },
    ]);
    expect(textOf(root)).toContain("50mm freunde");
    expect(textOf(root)).not.toContain("czepter.de");
  });
});
