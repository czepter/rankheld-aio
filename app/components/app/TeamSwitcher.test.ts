/* The team menu, the account-menu offer and the create dialog. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { germanT } from "../../test/locale-t";
import { loadSfc, vue } from "../../test/load-sfc";
import {
  click,
  findAll,
  mount,
  textOf,
  typeInto,
  vModelText,
  type TestNode,
} from "../../test/mount";
import { apiError } from "../../utils/analytics-ui";
import * as teamUtils from "../../utils/teams";

afterEach(() => vi.unstubAllGlobals());

const settle = async () => {
  for (let i = 0; i < 6; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

const teams: teamUtils.Team[] = [
  {
    cuid: "a",
    name: "Nord",
    role: "owner",
    ownerName: "Ich",
    memberCount: 2,
    propertyCount: 1,
  },
  {
    cuid: "b",
    name: "süd",
    role: "viewer",
    ownerName: "Alex",
    memberCount: 2,
    propertyCount: 1,
  },
];

const box = (tag: string) =>
  vue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        vue.h(tag, slots.default?.()),
  });

function common() {
  const stubs: Record<string, unknown> = {
    Icon: { render: () => null },
    NuxtLink: box("a"),
    DropdownMenuItem: vue.defineComponent({
      emits: ["select"],
      setup:
        (_props, { slots, emit }) =>
        () =>
          vue.h("item", { onClick: () => emit("select") }, slots.default?.()),
    }),
  };
  for (const name of [
    "DropdownMenu",
    "DropdownMenuTrigger",
    "DropdownMenuContent",
    "DropdownMenuSeparator",
  ]) {
    stubs[name] = box(name);
  }
  return stubs;
}

async function render(
  path: string,
  {
    modules = {},
    globals = {},
    stubs = {},
    props = {},
  }: {
    modules?: Record<string, unknown>;
    globals?: Record<string, unknown>;
    stubs?: Record<string, unknown>;
    props?: Record<string, unknown>;
  },
) {
  const component = await loadSfc(path, {
    modules: {
      "~/utils/teams": teamUtils,
      "~/utils/analytics-ui": { apiError },
      vue: { ...vue, vModelText },
      ...modules,
    },
    globals: {
      ref: vue.ref,
      computed: vue.computed,
      watch: vue.watch,
      nextTick: vue.nextTick,
      useId: () => "id",
      useLocalePath: () => (to: string) => to,
      useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
      ...globals,
    },
    render: true,
  });
  const root = mount(
    component,
    () => props,
    (app) => {
      app.config.warnHandler = () => {};
      app.config.globalProperties.$t = germanT as never;
      for (const [name, stub] of Object.entries({ ...common(), ...stubs })) {
        app.component(name, stub as never);
      }
    },
  );
  await settle();
  return root;
}

const tags = (from: TestNode, tag: string) =>
  findAll(from, (entry) => entry.tag === tag);

async function switcher(chosen: string | null) {
  const select = vi.fn();
  const tile = await loadSfc("app/components/app/TeamTile.vue", {
    globals: { computed: vue.computed },
    render: true,
  });
  const root = await render("app/components/app/TeamSwitcher.vue", {
    modules: {
      "~/composables/useTeams": {
        useTeams: () => ({
          teams: vue.ref(teams),
          selected: vue.ref(teams.find((t) => t.cuid === chosen) ?? null),
          select,
        }),
      },
    },
    stubs: { AppTeamTile: tile, AppTeamCreateDialog: box("create") },
  });
  return { root, select };
}

describe("team switcher", () => {
  it("lists all properties, the teams with the own role and the way to a new one", async () => {
    const { root } = await switcher("b");

    expect(tags(root, "item").map(textOf)).toEqual([
      "Alle Properties",
      "N Nord Besitzer",
      "S süd Leser",
      "Team verwalten",
      "Neues Team anlegen",
    ]);
    const current = findAll(
      root,
      (node) => node.props["aria-current"] === "true",
    );
    expect(current.map(textOf)).toEqual(["S süd Leser"]);
    expect(textOf(tags(root, "button")[0]!)).toBe("S süd Leser");
  });

  it("says all properties and how many teams while none is chosen", async () => {
    const { root } = await switcher(null);

    expect(textOf(tags(root, "button")[0]!)).toBe("Alle Properties 2 Teams");
  });

  it("chooses a team, or all of them", async () => {
    const { root, select } = await switcher(null);
    const items = tags(root, "item");

    (items[2]!.props.onClick as () => void)();
    (items[0]!.props.onClick as () => void)();

    expect(select.mock.calls).toEqual([["b"], [null]]);
  });
});

describe("the account menu", () => {
  async function shell(list: {
    enabled: boolean;
    teams: teamUtils.Team[];
    status?: string;
  }) {
    return render("app/components/app/AccountSettingsShell.vue", {
      modules: {
        "~/composables/useTeams": {
          useTeams: () => ({
            enabled: vue.ref(list.enabled),
            teams: vue.ref(list.teams),
            status: vue.ref(list.status ?? "success"),
          }),
        },
      },
      globals: {
        useRoute: () => ({ path: "/account" }),
        useRouter: () => ({ push: vi.fn() }),
        useAuth: () => ({ user: vue.ref(null), signOut: vi.fn() }),
      },
      stubs: { Button: box("b"), AppTeamCreateDialog: box("create") },
      props: { title: "Konto" },
    });
  }
  const offered = async (list: Parameters<typeof shell>[0]) =>
    tags(await shell(list), "button").map(textOf);

  it("offers a team to somebody without one", async () => {
    expect(await offered({ enabled: true, teams: [] })).toEqual([
      "Team anlegen",
    ]);
  });

  it.each([
    ["with a team", { enabled: true, teams }],
    ["while teams are off", { enabled: false, teams: [] }],
    ["before the list is there", { enabled: true, teams: [], status: "idle" }],
  ])("does not %s", async (_name, list) => {
    expect(await offered(list)).toEqual([]);
  });
});

describe("creating a team", () => {
  async function dialog(answer: () => unknown) {
    const choose = vi.fn();
    const navigateTo = vi.fn(async () => {});
    const open = vue.ref(true);
    const $fetch = vi.fn(async (_url: string, _options?: unknown) => answer());
    const root = await render("app/components/app/TeamCreateDialog.vue", {
      modules: { "~/composables/useTeams": { TEAMS_DATA_KEY: "teams" } },
      globals: {
        useTeamChoice: () => ({ choose }),
        useAuth: () => ({
          client: { getSession: async () => ({ data: { user: { id: "u" } } }) },
        }),
        refreshNuxtData: vi.fn(async () => {}),
        navigateTo,
        $fetch,
      },
      stubs: {
        Dialog: box("dialog"),
        DialogContent: box("div"),
        DialogHeader: box("div"),
        DialogTitle: box("h2"),
        DialogDescription: box("p"),
        DialogFooter: box("div"),
        Button: box("button"),
        Input: vue.defineComponent({
          emits: ["update:modelValue"],
          setup:
            (_props, { emit }) =>
            () =>
              vue.h("input", {
                "onUpdate:modelValue": (next: string) =>
                  emit("update:modelValue", next),
              }),
        }),
      },
      props: {
        open: true,
        "onUpdate:open": (value: boolean) => (open.value = value),
      },
    });
    const submit = async (name: string) => {
      typeInto(tags(root, "input")[0]!, name);
      (tags(root, "form")[0]!.props.onSubmit as (e: unknown) => void)({
        preventDefault() {},
      });
      await settle();
    };
    return { root, submit, choose, navigateTo, $fetch, open };
  }

  it("asks for a name before it asks the server", async () => {
    const page = await dialog(() => ({}));
    await page.submit("  ");
    expect(textOf(page.root)).toContain("Der Name braucht 1 bis 80 Zeichen.");
    expect(page.$fetch).not.toHaveBeenCalled();
  });

  it("chooses the new team and opens its page", async () => {
    const page = await dialog(() => ({ team: { cuid: "n" } }));
    await page.submit(" Nord ");
    expect(page.$fetch).toHaveBeenCalledWith("/api/teams", {
      method: "POST",
      body: { name: "Nord" },
    });
    expect(page.choose).toHaveBeenCalledWith("u", "n");
    expect(page.navigateTo).toHaveBeenCalledWith("/team/n");
    expect(page.open.value).toBe(false);
  });

  it("says when no more teams can be owned", async () => {
    const page = await dialog(() => {
      throw Object.assign(new Error("limit"), {
        statusCode: 409,
        data: { data: { code: "team_limit", limit: 10 } },
      });
    });
    await page.submit("Nord");
    expect(textOf(page.root)).toContain(
      "Du kannst höchstens 10 Teams besitzen.",
    );
    expect(page.navigateTo).not.toHaveBeenCalled();
    click(page.root, "Abbrechen");
    expect(page.open.value).toBe(false);
  });
});
