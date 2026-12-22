/* The team page per role, what it asks the server, and what it says before it
   changes something. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import * as memberActions from "../composables/useMemberActions";
import {
  PROJECTS_DATA_KEY,
  useProjectList,
  type ProjectSummary,
} from "../composables/useProjectData";
import { germanT } from "../test/locale-t";
import { loadSfc, vue as sfcVue } from "../test/load-sfc";
import {
  click,
  findAll,
  mount,
  textOf,
  typeInto,
  vModelText,
  type TestNode,
} from "../test/mount";
import { apiError } from "../utils/analytics-ui";
import * as memberUtils from "../utils/members";
import * as format from "../utils/prototype-format";
import * as teamUtils from "../utils/teams";
import type { ProjectRole } from "../../shared/utils/project-capabilities";

afterEach(() => vi.unstubAllGlobals());

const settle = async () => {
  for (let i = 0; i < 10; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

const BASE = "/api/teams/t";

type Call = { url: string; method: string; body?: unknown };

const member = (role: ProjectRole, name: string, self = false) => ({
  cuid: role === "owner" ? null : `m-${name}`,
  name,
  email: `${name.toLowerCase()}@example.com`,
  role,
  joinedAt: null,
  isSelf: self,
});

const refusal = (statusCode: number, data?: Record<string, unknown>) =>
  Object.assign(new Error("refused"), { statusCode, data: { data } });

const passThrough = (tag?: string) =>
  sfcVue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        tag ? sfcVue.h(tag, slots.default?.()) : slots.default?.(),
  });

const whenOpen = sfcVue.defineComponent({
  props: { open: Boolean },
  setup:
    (props, { slots }) =>
    () =>
      props.open ? sfcVue.h("dialog", slots.default?.()) : null,
});

const model = (tag: string) =>
  sfcVue.defineComponent({
    props: { modelValue: { type: [String, Boolean], default: "" } },
    emits: ["update:modelValue"],
    setup:
      (props, { emit }) =>
      () =>
        sfcVue.h(tag, {
          value: props.modelValue,
          "onUpdate:modelValue": (next: unknown) =>
            emit("update:modelValue", next),
        }),
  });

const STUBS: Record<string, unknown> = {
  RhButton: passThrough("button"),
  Button: sfcVue.defineComponent({
    props: { disabled: Boolean },
    setup:
      (props, { slots }) =>
      () =>
        sfcVue.h(
          "button",
          { disabled: props.disabled || undefined },
          slots.default?.(),
        ),
  }),
  RhChip: passThrough("span"),
  RhCard: sfcVue.defineComponent({
    props: { title: { type: String, default: "" } },
    setup:
      (props, { slots }) =>
      () =>
        sfcVue.h("div", [props.title, slots.default?.()]),
  }),
  Input: model("input"),
  Checkbox: model("checkbox"),
  Dialog: whenOpen,
  NuxtLink: passThrough("a"),
  Select: passThrough("div"),
  DropdownMenuItem: sfcVue.defineComponent({
    emits: ["select"],
    setup:
      (_props, { slots, emit }) =>
      () =>
        sfcVue.h(
          "button",
          { onClick: () => emit("select", { preventDefault() {} }) },
          slots.default?.(),
        ),
  }),
  Icon: { render: () => null },
};

for (const name of [
  "SelectTrigger",
  "SelectValue",
  "SelectContent",
  "SelectItem",
  "DropdownMenu",
  "DropdownMenuTrigger",
  "DropdownMenuContent",
  "DropdownMenuSeparator",
  "Popover",
  "PopoverTrigger",
  "PopoverContent",
  "DialogContent",
  "DialogHeader",
  "DialogTitle",
  "DialogDescription",
  "DialogFooter",
]) {
  STUBS[name] = passThrough(name === "SelectItem" ? "span" : undefined);
}

const PROJECTS = [
  {
    id: "p1",
    domain: "https://eins.de/",
    role: "owner",
    team: { cuid: "t", name: "Nord" },
  },
  { id: "p2", domain: "https://zwei.de/", role: "owner", team: null },
  {
    id: "p3",
    domain: "https://drei.de/",
    role: "owner",
    team: { cuid: "s", name: "Süd" },
  },
  { id: "p4", domain: "https://fremd.de/", role: "editor", team: null },
] as ProjectSummary[];

async function mountTeam(
  role: ProjectRole,
  {
    answer = () => ({}),
    status,
    gone,
    enabled = true,
    properties = [{ cuid: "p1", name: "Eins", domain: "https://eins.de/" }],
    alone = false,
  }: {
    answer?: (call: Call) => unknown;
    /** The status the team is refused with. */
    status?: number;
    /** The status the team starts to be refused with later on. */
    gone?: () => number;
    enabled?: boolean;
    properties?: { cuid: string; name: string; domain: string }[];
    alone?: boolean;
  } = {},
) {
  const calls: Call[] = [];
  const team = {
    cuid: "t",
    name: "Nord",
    role,
    ownerName: "Olivia",
    memberCount: alone ? 1 : 3,
    propertyCount: properties.length,
    properties,
  };
  const $fetch = vi.fn(
    async (url: string, options: { method?: string; body?: unknown } = {}) => {
      if (url === "/api/projects") return { projects: PROJECTS };
      const call = { url, method: options.method ?? "GET", body: options.body };
      calls.push(call);
      if (call.method === "GET") {
        if (status || gone?.()) throw refusal(status || gone!());
        if (url === BASE) return { team };
        if (url === `${BASE}/members`) {
          return {
            role,
            members: [
              member("owner", "Olivia", role === "owner"),
              ...(alone
                ? []
                : [
                    member("editor", "Ben", role === "editor"),
                    member("viewer", "Tom", role === "viewer"),
                  ]),
            ],
          };
        }
        if (url === `${BASE}/invitations`) {
          return {
            invitations: alone
              ? []
              : [
                  {
                    cuid: "i1",
                    email: "jana@example.com",
                    role: "viewer",
                    status: "pending",
                    expiresAt: new Date(
                      Date.now() + 6 * 86_400_000,
                    ).toISOString(),
                    createdAt: new Date().toISOString(),
                  },
                ],
          };
        }
      }
      return answer(call);
    },
  );

  const requests = new Map<string, unknown>();
  function useAsyncData(
    key: string,
    handler: () => Promise<unknown>,
    options: { watch?: vue.WatchSource[] } = {},
  ) {
    const known = requests.get(key);
    if (known) return known;
    const data = vue.ref<unknown>(undefined);
    const error = vue.ref<unknown>(null);
    const state = vue.ref("pending");
    const refresh = async () => {
      try {
        data.value = await handler();
        error.value = null;
        state.value = "success";
      } catch (failure) {
        error.value = failure;
        state.value = "error";
      }
    };
    const result = { data, error, status: state, refresh };
    /* The same Vue as the component's, so its computed values are seen. */
    if (options.watch) sfcVue.watch(options.watch, () => void refresh());
    const request = Object.assign(
      refresh().then(() => result),
      result,
    );
    requests.set(key, request);
    return request;
  }

  const select = vi.fn();
  const teamList = {
    ready: Promise.resolve(),
    enabled: sfcVue.ref(enabled),
    teams: sfcVue.ref(enabled ? [team] : []),
    selected: sfcVue.ref<unknown>(team),
    status: sfcVue.ref("success"),
    refresh: vi.fn(async () => {}),
    select,
  };
  const toast = { success: vi.fn(), error: vi.fn() };
  const hookOnce = vi.fn();
  const navigateTo = vi.fn(async () => {});
  const globals = {
    definePageMeta: () => {},
    useRoute: () => ({ params: { team: "t" }, query: {} }),
    useLocalePath: () => (to: string) => to,
    useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
    useNuxtApp: () => ({ $toast: toast, hooks: { hookOnce } }),
    useRequestHeaders: () => ({}),
    useId: () => "id",
    useAsyncData,
    useReturnFocus: () => {},
    createError: (input: Record<string, unknown>) =>
      Object.assign(new Error(String(input.statusMessage)), input),
    navigateTo,
    refreshNuxtData: vi.fn(async () => {}),
    ref: sfcVue.ref,
    computed: sfcVue.computed,
    watch: sfcVue.watch,
    nextTick: sfcVue.nextTick,
    onMounted: sfcVue.onMounted,
    $fetch,
  };
  for (const name of [
    "useRoute",
    "useAsyncData",
    "useRequestHeaders",
    "useI18n",
    "useNuxtApp",
  ] as const) {
    vi.stubGlobal(name, globals[name]);
  }
  vi.stubGlobal("$fetch", $fetch);
  vi.stubGlobal("document", { querySelector: () => null });
  vi.stubGlobal("CSS", { escape: (value: string) => value });

  const shared = {
    "~/utils/analytics-ui": { apiError },
    "~/utils/members": memberUtils,
    "~/utils/teams": teamUtils,
    "~/utils/prototype-format": format,
    "~/composables/useMemberActions": memberActions,
    "~/composables/useProjectData": { PROJECTS_DATA_KEY, useProjectList },
    "~/composables/useTeams": { useTeams: () => teamList },
    vue: { ...sfcVue, vModelText },
    "reka-ui": {
      AlertDialogRoot: whenOpen,
      AlertDialogPortal: passThrough(),
      AlertDialogOverlay: passThrough(),
      AlertDialogContent: passThrough("div"),
      AlertDialogTitle: passThrough("h2"),
      AlertDialogDescription: passThrough("p"),
      AlertDialogCancel: passThrough(),
    },
  };
  const load = (path: string) =>
    loadSfc(path, { modules: shared, globals, render: true });
  const components = {
    AppMemberRows: await load("app/components/app/MemberRows.vue"),
    AppInvitationRows: await load("app/components/app/InvitationRows.vue"),
    AppMemberInviteDialog: await load(
      "app/components/app/MemberInviteDialog.vue",
    ),
    AppMemberRemoveDialog: await load(
      "app/components/app/MemberRemoveDialog.vue",
    ),
    AppTeamPropertyDialog: await load(
      "app/components/app/TeamPropertyDialog.vue",
    ),
  };
  const page = await load("app/pages/team/[team].vue");

  const thrown: { statusCode?: number }[] = [];
  const host = sfcVue.defineComponent({
    render: () =>
      sfcVue.h(sfcVue.Suspense, null, { default: () => sfcVue.h(page) }),
  });
  const root = mount(
    host,
    () => ({}),
    (app) => {
      app.config.globalProperties.$t = germanT as never;
      app.config.warnHandler = () => {};
      app.config.errorHandler = (error) => {
        thrown.push(error as { statusCode?: number });
      };
      for (const [name, stub] of Object.entries({ ...STUBS, ...components })) {
        app.component(name, stub as never);
      }
    },
  );
  await settle();

  const buttons = () => findAll(root, (node) => node.tag === "button");
  return {
    root,
    calls,
    thrown,
    toast,
    hookOnce,
    navigateTo,
    select,
    text: () => textOf(root),
    labels: () => buttons().map((node) => textOf(node)),
    async press(label: string) {
      click(root, label);
      await settle();
    },
    /** The confirm button of the open question, last on the page. */
    async confirm(label: string) {
      const button = buttons()
        .filter((node) => textOf(node) === label)
        .at(-1)!;
      (button.props.onClick as () => void)();
      await settle();
    },
    async fire(node: TestNode, event: string, payload?: unknown) {
      (node.props[event] as (value?: unknown) => void)(payload);
      await settle();
    },
    boxes: () => findAll(root, (node) => node.tag === "checkbox"),
    inputs: () => findAll(root, (node) => node.tag === "input"),
    forms: () => findAll(root, (node) => node.tag === "form"),
  };
}

const writes = (calls: Call[]) => calls.filter((call) => call.method !== "GET");

describe("team page", () => {
  it("does not exist while teams are off", async () => {
    const page = await mountTeam("owner", { enabled: false });
    expect(page.thrown.map((error) => error.statusCode)).toContain(404);
    expect(page.calls).toEqual([]);
  });

  it("gives the owner members, invitations, properties and the settings", async () => {
    const page = await mountTeam("owner");
    for (const label of [
      "Person einladen",
      "Ben entfernen…",
      "Erneut senden",
      "Properties hinzufügen",
      "Herausnehmen",
      "Umbenennen",
      "Team löschen",
    ]) {
      expect(page.labels()).toContain(label);
    }
    expect(page.labels()).not.toContain("Team verlassen");
    expect(page.labels()).not.toContain("Eigentum übertragen…");
    expect(page.text()).toContain("Du kannst es nicht verlassen.");
    expect(page.text()).toContain("jana@example.com");
  });

  it.each(["editor", "viewer"] as const)(
    "lets the %s read and leave, nothing else",
    async (role) => {
      const page = await mountTeam(role);
      expect(page.text()).toContain("olivia@example.com");
      expect(page.text()).toContain("eins.de");
      expect(page.text()).toContain(
        "Kosten zählen auf das Kontingent von Olivia.",
      );
      expect(page.labels()).toEqual(["Team verlassen"]);
      expect(page.calls.map((call) => call.url).sort()).toEqual([
        BASE,
        `${BASE}/members`,
      ]);
    },
  );

  it.each([
    [404, "Dieses Team gibt es nicht oder du hast keinen Zugriff mehr darauf."],
    [500, "Das Team konnte nicht geladen werden"],
  ])("answers a refused team (%i) with its own state", async (status, text) => {
    const page = await mountTeam("viewer", { status });
    expect(page.text()).toContain(text);
    expect(page.labels()).toContain(
      status === 404 ? "Zu meinen Properties" : "Erneut versuchen",
    );
  });

  it("says when the team is empty of people and properties", async () => {
    const page = await mountTeam("owner", { alone: true, properties: [] });
    expect(page.text()).toContain("Noch niemand sonst hier");
    expect(page.text()).toContain("In Nord gibt es noch keine Properties.");
  });

  it("offers own properties and warns before one moves", async () => {
    const page = await mountTeam("owner", { answer: () => ({ added: 2 }) });
    await page.press("Properties hinzufügen");
    expect(page.text()).toContain(
      "2 Personen aus Nord bekommen dadurch Zugriff.",
    );
    /* Not the one already in it, not somebody else's. */
    expect(page.boxes()).toHaveLength(2);
    expect(page.text()).toContain("In Team Süd");
    expect(page.text()).not.toContain("fremd.de");

    /* drei.de sorts first. */
    const [drei, zwei] = page.boxes();
    await page.fire(zwei!, "onUpdate:modelValue", true);
    expect(page.text()).not.toContain("verlässt das Team");
    expect(page.labels()).toContain("Hinzufügen");

    await page.fire(drei!, "onUpdate:modelValue", true);
    expect(page.text()).toContain(
      "drei.de verlässt das Team Süd. Wer nur darüber Zugriff hatte, verliert ihn.",
    );
    expect(writes(page.calls)).toEqual([]);

    await page.press("Verschieben");
    expect(writes(page.calls)).toEqual([
      {
        url: `${BASE}/properties`,
        method: "POST",
        body: { projectCuids: ["p3", "p2"] },
      },
    ]);
    expect(page.toast.success).toHaveBeenCalledWith(
      "2 Properties hinzugefügt.",
    );
  });

  it("keeps the dialog open and says why when adding fails", async () => {
    const page = await mountTeam("owner", {
      answer: () => {
        throw refusal(404, { code: "property_not_found" });
      },
    });
    await page.press("Properties hinzufügen");
    await page.fire(page.boxes()[0]!, "onUpdate:modelValue", true);
    await page.press("Verschieben");
    expect(page.text()).toContain(
      "Eine der Properties gehört dir nicht mehr oder ist nicht mehr im Team.",
    );
  });

  it("takes a property out only after the question", async () => {
    const page = await mountTeam("owner", { answer: () => ({ removed: 1 }) });
    await page.press("Herausnehmen");
    expect(writes(page.calls)).toEqual([]);
    expect(page.text()).toContain("eins.de aus Nord nehmen?");
    expect(page.text()).toContain(
      "Direkt eingeladene Personen behalten ihren Zugriff.",
    );
    await page.confirm("Herausnehmen");
    expect(writes(page.calls)).toEqual([
      {
        url: `${BASE}/properties/remove`,
        method: "POST",
        body: { projectCuids: ["p1"] },
      },
    ]);
  });

  it("removes a person only after the question", async () => {
    const page = await mountTeam("owner", { answer: () => ({}) });
    await page.press("Ben entfernen…");
    expect(page.text()).toContain("Ben aus Nord entfernen?");
    expect(page.text()).toContain("Direkte Einladungen zu Properties bleiben.");
    await page.press("Ben entfernen");
    expect(writes(page.calls)).toEqual([
      { url: `${BASE}/members/m-Ben`, method: "DELETE", body: undefined },
    ]);
    expect(page.toast.success).toHaveBeenCalledWith(
      "Ben ist nicht mehr in Nord.",
    );
  });

  it("says so when the person was gone already", async () => {
    const page = await mountTeam("owner", {
      answer: () => {
        throw refusal(404, { code: "member_not_found" });
      },
    });
    await page.press("Ben entfernen…");
    await page.press("Ben entfernen");
    expect(page.toast.error).toHaveBeenCalledWith(
      "Diese Person ist nicht mehr im Team.",
    );
  });

  it("keeps the focus on the page when the team is gone meanwhile", async () => {
    let status = 0;
    const page = await mountTeam("viewer", {
      gone: () => status,
      answer: () => {
        status = 404;
        throw refusal(404, { code: "team_not_found" });
      },
    });
    const [heading] = findAll(page.root, (node) => node.tag === "h1");
    const focus = vi.fn();
    Object.assign(heading!, { focus });
    await page.press("Team verlassen");
    await page.confirm("Team verlassen");
    expect(page.text()).toContain("Dieses Team gibt es nicht oder du hast");
    expect(focus).toHaveBeenCalled();
  });

  it("changes a role", async () => {
    const page = await mountTeam("owner");
    const select = findAll(
      page.root,
      (node) => node.props["onUpdate:modelValue"] !== undefined,
    ).find((node) => node.tag === "div")!;
    await page.fire(select, "onUpdate:modelValue", "viewer");
    expect(writes(page.calls)).toEqual([
      {
        url: `${BASE}/members/m-Ben`,
        method: "PATCH",
        body: { role: "viewer" },
      },
    ]);
  });

  it("invites with the team's words and hands the link over", async () => {
    const page = await mountTeam("owner", {
      answer: () => ({
        invitation: { expiresAt: "2026-12-28T12:00:00.000Z" },
        link: "https://app.test/invite/x",
        mail: "failed",
      }),
    });
    await page.press("Person einladen");
    expect(page.text()).toContain("Arbeitet an den Properties des Teams");
    const inviteForm = page
      .forms()
      .find((form) => textOf(form).includes("Einladung senden"))!;
    const [field] = findAll(inviteForm, (node) => node.tag === "input");
    typeInto(field!, "neu@example.com");
    await page.fire(inviteForm, "onSubmit", { preventDefault() {} });
    expect(writes(page.calls)).toEqual([
      {
        url: `${BASE}/invitations`,
        method: "POST",
        body: { email: "neu@example.com", role: "viewer", locale: "de" },
      },
    ]);
    expect(page.inputs().map((input) => input.props.value)).toContain(
      "https://app.test/invite/x",
    );
  });

  it("renames, and says why a name is refused", async () => {
    let fail = false;
    const page = await mountTeam("owner", {
      answer: () => {
        if (fail) throw refusal(400, { code: "invalid_team_name", max: 80 });
        return {};
      },
    });
    const rename = async (value: string) => {
      typeInto(page.inputs()[0]!, value);
      await page.fire(page.forms().at(-1)!, "onSubmit", {
        preventDefault() {},
      });
    };

    await rename("   ");
    expect(page.text()).toContain("Der Name braucht 1 bis 80 Zeichen.");
    expect(writes(page.calls)).toEqual([]);

    await rename("Neu");
    expect(writes(page.calls)).toEqual([
      { url: BASE, method: "PATCH", body: { name: "Neu" } },
    ]);
    expect(page.toast.success).toHaveBeenCalledWith("Name gespeichert.");

    fail = true;
    await rename("Anders");
    expect(page.text()).toContain("Der Name braucht 1 bis 80 Zeichen.");
  });

  it.each([
    ["owner", "Team löschen", "Nord löschen?", BASE, "DELETE"],
    ["viewer", "Team verlassen", "Nord verlassen?", `${BASE}/leave`, "POST"],
  ] as const)(
    "leaves the page after the %s confirms '%s'",
    async (role, label, title, url, method) => {
      const page = await mountTeam(role);
      await page.press(label);
      expect(page.text()).toContain(title);
      expect(writes(page.calls)).toEqual([]);
      await page.confirm(label);
      expect(writes(page.calls)).toEqual([{ url, method, body: undefined }]);
      expect(page.select).toHaveBeenCalledWith(null);
      expect(page.navigateTo).toHaveBeenCalledWith("/dashboard");

      /* The focus goes to the title of the page that follows. */
      const next = { tabIndex: 0, focus: vi.fn() };
      vi.stubGlobal("document", { querySelector: () => next });
      const [hook, focusTitle] = page.hookOnce.mock.calls[0]!;
      expect(hook).toBe("page:finish");
      await (focusTitle as () => Promise<void>)();
      expect(next).toMatchObject({ tabIndex: -1 });
      expect(next.focus).toHaveBeenCalled();
    },
  );

  it("stays and says so when leaving fails", async () => {
    const page = await mountTeam("viewer", {
      answer: () => {
        throw refusal(409, { code: "owner_cannot_leave" });
      },
    });
    await page.press("Team verlassen");
    await page.confirm("Team verlassen");
    expect(page.text()).toContain(
      "Der Besitzer kann das Team nicht verlassen.",
    );
    expect(page.navigateTo).not.toHaveBeenCalled();
  });
});
