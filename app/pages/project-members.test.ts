/* The members page per role, what it asks the server, and that without a role
   (teams off) it does not exist. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { useProjectCapabilities } from "../composables/useProjectCapabilities";
import {
  PROJECTS_DATA_KEY,
  useProjectList,
} from "../composables/useProjectData";
import * as memberActions from "../composables/useMemberActions";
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
import * as quotaError from "../utils/quota-error";
import * as teamUtils from "../utils/teams";
import type { ProjectRole } from "../../shared/utils/project-capabilities";

afterEach(() => vi.unstubAllGlobals());

const settle = async () => {
  for (let i = 0; i < 8; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

const BASE = "/api/projects/p";

type Call = { url: string; method: string; body?: unknown };

const member = (role: ProjectRole, name: string, self = false) => ({
  cuid: role === "owner" ? null : `m-${name}`,
  name,
  email: `${name.toLowerCase()}@example.com`,
  role,
  joinedAt: null,
  isSelf: self,
  directRole: role === "owner" ? null : role,
  viaTeam: false,
});

function membersFor(me: ProjectRole) {
  return {
    role: me,
    members: [
      member("owner", "Olivia", me === "owner"),
      member("editor", "Ben", me === "editor"),
      member("viewer", "Tom", me === "viewer"),
    ],
  };
}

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

const STUBS: Record<string, unknown> = {
  RhButton: passThrough("button"),
  Button: passThrough("button"),
  RhChip: passThrough("span"),
  RhCard: sfcVue.defineComponent({
    props: { title: { type: String, default: "" } },
    setup:
      (props, { slots }) =>
      () =>
        sfcVue.h("div", [props.title, slots.default?.()]),
  }),
  Input: sfcVue.defineComponent({
    props: { modelValue: { type: String, default: "" } },
    emits: ["update:modelValue"],
    setup:
      (props, { emit }) =>
      () =>
        sfcVue.h("input", {
          value: props.modelValue,
          "onUpdate:modelValue": (next: string) =>
            emit("update:modelValue", next),
        }),
  }),
  Dialog: whenOpen,
  Switch: sfcVue.defineComponent({
    props: { modelValue: Boolean, disabled: Boolean },
    emits: ["update:modelValue"],
    setup:
      (props, { emit, attrs }) =>
      () =>
        sfcVue.h("button", {
          role: "switch",
          "aria-checked": String(props.modelValue),
          "aria-label": attrs["aria-label"],
          disabled: props.disabled,
          "aria-disabled": attrs["aria-disabled"],
          onClick: () => emit("update:modelValue", !props.modelValue),
        }),
  }),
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

async function mountMembers(
  role: ProjectRole | undefined,
  answer: (call: Call) => unknown = (call) =>
    call.url === `${BASE}/mails` ? { enabled: true } : {},
  /** The status the member list is refused with. */
  membersStatus?: number,
  /** What the member list holds instead of the usual three. */
  memberList?: () => unknown,
) {
  const calls: Call[] = [];
  const $fetch = vi.fn(
    async (url: string, options: { method?: string; body?: unknown } = {}) => {
      if (url === "/api/projects") {
        return {
          projects: [{ id: "p", name: "Shop", ownerName: "Olivia", role }],
        };
      }
      const call = { url, method: options.method ?? "GET", body: options.body };
      calls.push(call);
      if (call.method === "GET") {
        if (url === `${BASE}/members`) {
          if (!membersStatus) return memberList?.() ?? membersFor(role!);
          throw Object.assign(new Error("refused"), {
            statusCode: membersStatus,
          });
        }
        if (url === `${BASE}/invitations`) {
          return {
            invitations: [
              {
                cuid: "i1",
                email: "jana@example.com",
                role: "viewer",
                status: "pending",
                expiresAt: new Date(Date.now() + 6 * 86_400_000).toISOString(),
                createdAt: new Date().toISOString(),
              },
            ],
          };
        }
      }
      return answer(call);
    },
  );

  /* Like Nuxt's: one request and one state per key. */
  const requests = new Map<string, unknown>();
  function useAsyncData(key: string, handler: () => Promise<unknown>) {
    const known = requests.get(key);
    if (known) return known;
    const data = vue.ref<unknown>(undefined);
    const error = vue.ref<unknown>(null);
    const status = vue.ref("pending");
    const refresh = async () => {
      try {
        data.value = await handler();
        error.value = null;
        status.value = "success";
      } catch (failure) {
        error.value = failure;
        status.value = "error";
      }
    };
    const result = { data, error, status, refresh };
    const request = Object.assign(
      refresh().then(() => result),
      result,
    );
    requests.set(key, request);
    return request;
  }

  const toast = { success: vi.fn(), error: vi.fn() };
  const navigateTo = vi.fn(async () => {});
  const globals = {
    definePageMeta: () => {},
    useRoute: () => ({ params: { project: "p" }, query: {} }),
    useLocalePath: () => (to: string) => to,
    useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
    useNuxtApp: () => ({ $toast: toast }),
    useRequestHeaders: () => ({}),
    useId: () => "id",
    useAsyncData,
    createError: (input: Record<string, unknown>) =>
      Object.assign(new Error(String(input.statusMessage)), input),
    navigateTo,
    refreshNuxtData: vi.fn(async () => {}),
    ref: sfcVue.ref,
    computed: sfcVue.computed,
    watch: sfcVue.watch,
    nextTick: sfcVue.nextTick,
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
  /* The page puts the focus back after a request; tests that care stub their
     own. */
  if (!("document" in globalThis)) {
    vi.stubGlobal("document", { querySelector: () => null });
    vi.stubGlobal("CSS", { escape: (value: string) => value });
  }

  const shared = {
    "~/utils/analytics-ui": { apiError },
    "~/utils/quota-error": quotaError,
    "~/utils/members": memberUtils,
    "~/utils/teams": teamUtils,
    "~/composables/useMemberActions": memberActions,
    "~/composables/useProjectCapabilities": { useProjectCapabilities },
    "~/composables/useProjectData": { PROJECTS_DATA_KEY, useProjectList },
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
    AppProjectMailsCard: await load("app/components/app/ProjectMailsCard.vue"),
  };
  const page = await load("app/pages/project/[project]/settings/members.vue");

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
    navigateTo,
    text: () => textOf(root),
    labels: () => buttons().map((node) => textOf(node)),
    async press(label: string) {
      click(root, label);
      await settle();
    },
    async fire(node: TestNode, event: string, payload?: unknown) {
      (node.props[event] as (value?: unknown) => void)(payload);
      await settle();
    },
    mailSwitch: () =>
      findAll(root, (node) => node.props.role === "switch")[0] ?? null,
    inputs: () => findAll(root, (node) => node.tag === "input"),
    forms: () => findAll(root, (node) => node.tag === "form"),
  };
}

const writes = (calls: Call[]) => calls.filter((call) => call.method !== "GET");

describe("settings/members", () => {
  it("does not exist without a role, as with teams off", async () => {
    const page = await mountMembers(undefined);
    expect(page.thrown.map((error) => error.statusCode)).toContain(404);
    expect(page.calls).toEqual([]);
  });

  it("gives the owner invite, roles, removal and the invitations", async () => {
    const page = await mountMembers("owner");
    expect(page.labels()).toContain("Person einladen");
    expect(page.labels()).toContain("Ben entfernen…");
    expect(page.labels()).toContain("Erneut senden");
    expect(page.labels()).not.toContain("Property verlassen");
    expect(page.text()).toContain("jana@example.com");
    expect(page.text()).toContain("Offen · noch 6 Tage");
    expect(page.text()).toContain(
      "Kosten zählen auf das Kontingent von Olivia.",
    );
    expect(page.text()).toContain("Du kannst sie nicht verlassen.");
    expect(page.text()).not.toContain("Olivia entfernen");
  });

  it.each(["editor", "viewer"] as const)(
    "shows the %s the list, no management and the way out",
    async (role) => {
      const page = await mountMembers(role);
      expect(page.text()).toContain("olivia@example.com");
      expect(page.labels()).toContain("Property verlassen");
      for (const label of [
        "Person einladen",
        "Ben entfernen…",
        "Tom entfernen…",
        "Erneut senden",
      ]) {
        expect(page.labels()).not.toContain(label);
      }
      expect(page.calls.map((call) => call.url)).toEqual([`${BASE}/members`]);
    },
  );

  describe("the mail switch", () => {
    it("is the owner's: on by default, naming where the mails go", async () => {
      const page = await mountMembers("owner");
      expect(page.mailSwitch()?.props["aria-label"]).toBe("Mails zu Shop");
      expect(page.mailSwitch()?.props["aria-checked"]).toBe("true");
      expect(page.text()).toContain("gehen an olivia@example.com.");
      expect(page.text()).not.toContain("Niemand sonst bekommt Mails.");
    });

    it.each(["editor", "viewer"] as const)(
      "is not shown to the %s, which never asks for it",
      async (role) => {
        const page = await mountMembers(role);
        expect(page.mailSwitch()).toBeNull();
        expect(page.calls.map((call) => call.url)).not.toContain(
          `${BASE}/mails`,
        );
      },
    );

    it("switches off with one request, then says what that means", async () => {
      const page = await mountMembers("owner", (call) =>
        call.url === `${BASE}/mails` ? { enabled: call.method === "GET" } : {},
      );

      await page.fire(page.mailSwitch()!, "onClick");

      expect(writes(page.calls)).toEqual([
        {
          url: `${BASE}/mails`,
          method: "PUT",
          body: { enabled: false },
        },
      ]);
      expect(page.mailSwitch()?.props["aria-checked"]).toBe("false");
      expect(page.text()).toContain("Aus");
      expect(page.text()).toContain("Niemand sonst bekommt Mails.");
    });

    it("stays focusable while it saves", async () => {
      const page = await mountMembers("owner", (call) =>
        call.method === "PUT" ? new Promise(() => {}) : { enabled: true },
      );

      await page.fire(page.mailSwitch()!, "onClick");

      expect(page.mailSwitch()?.props.disabled).toBeFalsy();
      expect(page.mailSwitch()?.props["aria-disabled"]).toBe(true);
    });

    it("stays as it was and says so when saving fails", async () => {
      const page = await mountMembers("owner", (call) => {
        if (call.method === "PUT") throw new Error("down");
        return call.url === `${BASE}/mails` ? { enabled: true } : {};
      });

      await page.fire(page.mailSwitch()!, "onClick");

      expect(page.toast.error).toHaveBeenCalledWith("Das hat nicht geklappt.");
      expect(page.mailSwitch()?.props["aria-checked"]).toBe("true");
    });
  });

  describe("focus after a request", () => {
    /* The browser drops it on the page when the control is disabled or gone. */
    function lostFocus() {
      const body = {};
      const selectors: string[] = [];
      const focus = vi.fn();
      vi.stubGlobal("document", {
        body,
        activeElement: body,
        querySelector: (selector: string) => {
          selectors.push(selector);
          return { focus };
        },
      });
      vi.stubGlobal("CSS", { escape: (value: string) => value });
      return { selectors, focus };
    }

    it("goes back to the role that was changed", async () => {
      const { selectors, focus } = lostFocus();
      const page = await mountMembers("owner");
      const [select] = findAll(
        page.root,
        (node) => node.props["onUpdate:modelValue"] !== undefined,
      );

      await page.fire(select!, "onUpdate:modelValue", "viewer");

      expect(selectors).toEqual(['[data-member-role="m-Ben"]']);
      expect(focus).toHaveBeenCalledTimes(1);
    });

    it.each(["sent", "failed"])(
      "goes back to the resend button (mail %s)",
      async (mail) => {
        const { selectors, focus } = lostFocus();
        const page = await mountMembers("owner", () => ({
          invitation: { expiresAt: "2026-12-28T12:00:00.000Z" },
          link: "https://app.test/invite/again",
          mail,
        }));

        await page.press("Erneut senden");

        expect(selectors).toEqual([
          '[data-invitation-resend="jana@example.com"]',
        ]);
        expect(focus).toHaveBeenCalledTimes(1);
      },
    );
  });

  it("removes only after the question, which lists what happens", async () => {
    const page = await mountMembers("owner", () => ({ removed: true }));
    await page.press("Ben entfernen…");
    expect(writes(page.calls)).toEqual([]);
    expect(page.text()).toContain("Ben aus Shop entfernen?");
    expect(page.text()).toContain(
      "Hat Ben danach auf keine Property mehr Zugriff, werden auch die KI-Zugänge widerrufen.",
    );
    await page.press("Ben entfernen");
    expect(writes(page.calls)).toEqual([
      { url: `${BASE}/members/m-Ben`, method: "DELETE", body: undefined },
    ]);
    expect(page.toast.success).toHaveBeenCalledWith(
      "Ben hat keinen Zugriff mehr.",
    );
  });

  it("hands the property over only after the question, which lists the consequences", async () => {
    const page = await mountMembers("owner", () => ({
      transferred: true,
      connectionsReleased: 1,
    }));
    expect(page.labels()).toContain("Eigentum übertragen…");
    await page.press("Eigentum übertragen…");
    expect(writes(page.calls)).toEqual([]);
    expect(page.text()).toContain("Eigentum an Ben übertragen");
    expect(page.text()).toContain("Ben wird Besitzer von Shop.");
    expect(page.text()).toContain(
      "Du wirst Bearbeiter. Ben kann dich wieder zum Besitzer machen.",
    );
    expect(page.text()).toContain(
      "Kosten für bezahlte Abrufe zählen ab jetzt auf Ben.",
    );
    expect(page.text()).toContain(
      "Deine Verbindungen zu Google, Bing und Analytics werden gelöst.",
    );
    await page.press("Eigentum übertragen");
    expect(writes(page.calls)).toEqual([
      {
        url: `${BASE}/transfer`,
        method: "POST",
        body: { memberCuid: "m-Ben" },
      },
    ]);
    expect(page.toast.success).toHaveBeenCalledWith(
      "Ben ist jetzt Besitzer. Du bist Bearbeiter.",
    );
  });

  describe("focus after the hand-over question closes", () => {
    const closing = (page: Awaited<ReturnType<typeof mountMembers>>) =>
      findAll(
        page.root,
        (node) => node.props.onCloseAutoFocus !== undefined,
      )[0]!;

    function stubDocument(buttonFor: (selector: string) => unknown) {
      vi.stubGlobal("document", { querySelector: buttonFor });
      vi.stubGlobal("CSS", { escape: (value: string) => value });
    }

    it("goes back to the row's button when it is dismissed", async () => {
      const focus = vi.fn();
      const selectors: string[] = [];
      stubDocument((selector) => {
        selectors.push(selector);
        return { focus };
      });
      const page = await mountMembers("owner");
      await page.press("Eigentum übertragen…");
      const event = { preventDefault: vi.fn() };

      await page.fire(closing(page), "onCloseAutoFocus", event);

      expect(selectors).toEqual(['[data-member-actions="m-Ben"]']);
      expect(event.preventDefault).toHaveBeenCalledTimes(1);
      expect(focus).toHaveBeenCalledTimes(1);
    });

    it("leaves the focus alone when the row is gone", async () => {
      const focus = vi.fn();
      stubDocument(() => null);
      const page = await mountMembers("owner");
      await page.press("Eigentum übertragen…");
      const event = { preventDefault: vi.fn() };

      await page.fire(closing(page), "onCloseAutoFocus", event);

      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(focus).not.toHaveBeenCalled();
    });
  });

  it.each(["editor", "viewer"] as const)(
    "gives the %s no way to hand the property over",
    async (role) => {
      const page = await mountMembers(role);
      expect(page.labels()).not.toContain("Eigentum übertragen…");
    },
  );

  it("says so when somebody else was faster", async () => {
    const page = await mountMembers("owner", (call) => {
      if (call.url === `${BASE}/transfer`) {
        throw Object.assign(new Error("conflict"), {
          statusCode: 409,
          data: { data: { code: "owner_changed" } },
        });
      }
      return {};
    });
    await page.press("Eigentum übertragen…");
    await page.press("Eigentum übertragen");
    expect(page.toast.error).toHaveBeenCalledWith(
      "Die Property hat inzwischen einen anderen Besitzer.",
    );
  });

  it("keeps the question open when the new owner's quota is too small", async () => {
    const page = await mountMembers("owner", (call) => {
      if (call.url === `${BASE}/transfer`) {
        throw Object.assign(new Error("conflict"), {
          statusCode: 409,
          data: { data: { code: "transfer_quota_exceeded" } },
        });
      }
      return {};
    });
    await page.press("Eigentum übertragen…");
    await page.press("Eigentum übertragen");
    expect(page.text()).toContain(
      "Das Messkontingent von Ben reicht für diese Property nicht.",
    );
    expect(page.toast.error).not.toHaveBeenCalled();
  });

  it("leaves after the question and goes to the dashboard", async () => {
    const page = await mountMembers("viewer", () => ({ left: true }));
    await page.press("Property verlassen");
    expect(writes(page.calls)).toEqual([]);
    const confirm = page.labels().lastIndexOf("Property verlassen");
    const button = findAll(page.root, (node) => node.tag === "button")[
      confirm
    ]!;
    await page.fire(button, "onClick");
    expect(writes(page.calls)).toEqual([
      { url: `${BASE}/leave`, method: "POST", body: undefined },
    ]);
    expect(page.navigateTo).toHaveBeenCalledWith("/dashboard");
  });

  it("invites as viewer unless said otherwise and shows the link once", async () => {
    const page = await mountMembers("owner", () => ({
      invitation: { expiresAt: "2026-12-28T12:00:00.000Z" },
      link: "https://app.test/invite/secret",
      mail: "sent",
    }));
    await page.press("Person einladen");

    await page.fire(page.forms()[0]!, "onSubmit", { preventDefault() {} });
    expect(page.text()).toContain(
      "Bitte eine gültige E-Mail-Adresse eingeben.",
    );
    expect(writes(page.calls)).toEqual([]);

    typeInto(page.inputs()[0]!, "Neu@Example.com");
    await page.fire(page.forms()[0]!, "onSubmit", { preventDefault() {} });
    expect(writes(page.calls)).toEqual([
      {
        url: `${BASE}/invitations`,
        method: "POST",
        body: { email: "neu@example.com", role: "viewer", locale: "de" },
      },
    ]);
    expect(page.text()).toContain("Einladung gesendet");
    expect(page.inputs().map((input) => input.props.value)).toContain(
      "https://app.test/invite/secret",
    );
  });

  it("says that an address already has an open invitation before replacing it", async () => {
    const page = await mountMembers("owner", () => ({
      invitation: { expiresAt: "2026-12-28T12:00:00.000Z" },
      link: "https://app.test/invite/new",
      mail: "sent",
    }));
    await page.press("Person einladen");
    typeInto(page.inputs()[0]!, "Jana@example.com");
    await page.fire(page.forms()[0]!, "onSubmit", { preventDefault() {} });

    expect(page.text()).toContain(
      "Für diese Adresse gibt es schon eine offene Einladung.",
    );
    expect(page.inputs()[0]!.props["aria-invalid"]).toBe("true");
    expect(writes(page.calls)).toEqual([]);

    const [notice] = findAll(
      page.root,
      (node) => node.props["data-open-invitation"] !== undefined,
    );
    const [resend] = findAll(notice!, (node) => node.tag === "button");
    await page.fire(resend!, "onClick");
    expect(writes(page.calls)).toEqual([
      {
        url: `${BASE}/invitations`,
        method: "POST",
        body: { email: "jana@example.com", role: "viewer", locale: "de" },
      },
    ]);
    expect(page.text()).toContain("Einladung gesendet");
  });

  it("takes the resend away when the address is typed over", async () => {
    const page = await mountMembers("owner", () => ({
      invitation: { expiresAt: "2026-12-28T12:00:00.000Z" },
      link: "https://app.test/invite/new",
      mail: "sent",
    }));
    await page.press("Person einladen");
    typeInto(page.inputs()[0]!, "jana@example.com");
    await page.fire(page.forms()[0]!, "onSubmit", { preventDefault() {} });
    const open = () =>
      findAll(
        page.root,
        (node) => node.props["data-open-invitation"] !== undefined,
      );
    expect(open()).toHaveLength(1);

    typeInto(page.inputs()[0]!, "other@example.com");
    await settle();

    expect(open()).toHaveLength(0);
    expect(writes(page.calls)).toEqual([]);
  });

  it("hands the link over when the mail did not go out", async () => {
    const page = await mountMembers("owner", () => ({
      invitation: { expiresAt: "2026-12-28T12:00:00.000Z" },
      link: "https://app.test/invite/again",
      mail: "failed",
    }));
    await page.press("Erneut senden");
    expect(page.text()).toContain(
      "Die E-Mail an jana@example.com konnte nicht gesendet werden.",
    );
    expect(page.inputs().map((input) => input.props.value)).toContain(
      "https://app.test/invite/again",
    );
  });

  it.each([
    [404, "Du hast keinen Zugriff mehr auf diese Property"],
    [500, "Die Mitglieder konnten nicht geladen werden"],
  ])("answers a refused list (%i) with its own state", async (status, text) => {
    const page = await mountMembers("viewer", () => ({}), status);
    expect(page.text()).toContain(text);
    expect(page.labels()).toContain(
      status === 404 ? "Zu meinen Properties" : "Erneut versuchen",
    );
  });

  describe("people from the property's team", () => {
    const north = { cuid: "n", name: "Nord" };
    const viaTeam = (name: string, role: ProjectRole, self = false) => ({
      ...member(role, name, self),
      cuid: null,
      directRole: null,
      viaTeam: true,
    });
    const both = (name: string, self = false) => ({
      ...member("editor", name, self),
      directRole: "viewer" as const,
      viaTeam: true,
    });
    const list =
      (me: ProjectRole, team: typeof north | null, ...members: unknown[]) =>
      () => ({
        role: me,
        team,
        members: [member("owner", "Olivia", me === "owner"), ...members],
      });

    it("marks them with the team and offers nothing to change", async () => {
      const page = await mountMembers(
        "owner",
        undefined,
        undefined,
        list("owner", north, viaTeam("Tea", "viewer")),
      );
      expect(page.text()).toContain("über Team Nord");
      expect(page.text()).toContain("tea@example.com");
      expect(page.labels()).not.toContain("Tea entfernen…");
      /* Their row has no menu, and so no disabled way out either. */
      expect(
        page.labels().filter((label) => label.startsWith("Property verlassen")),
      ).toHaveLength(1);
    });

    it("says 'a team' where the name is not for this reader", async () => {
      const page = await mountMembers(
        "viewer",
        undefined,
        undefined,
        list("viewer", null, viaTeam("Tea", "viewer")),
      );
      expect(page.text()).toContain("über ein Team");
      expect(page.text()).not.toContain("über Team ");
    });

    it("offers no way out to somebody who is there through the team alone", async () => {
      const page = await mountMembers(
        "viewer",
        undefined,
        undefined,
        list("viewer", north, viaTeam("Tea", "viewer", true)),
      );
      expect(page.labels()).not.toContain("Property verlassen");
    });

    it("does not promise an end of access when only the invitation goes", async () => {
      const page = await mountMembers(
        "owner",
        () => ({ removed: true }),
        undefined,
        list("owner", north, both("Ben")),
      );
      expect(page.text()).toContain("Es gilt Bearbeiter.");
      await page.press("Ben entfernen…");
      expect(page.text()).toContain("Einladung von Ben zu Shop entfernen?");
      expect(page.text()).toContain("Ben behält den Zugriff über Team Nord.");
      expect(page.text()).not.toContain(
        "Der Zugriff auf diese Property endet.",
      );
      await page.press("Einladung entfernen");
      expect(page.toast.success).toHaveBeenCalledWith(
        "Ben hat nur noch Zugriff über Team Nord.",
      );
    });

    it("stays on the page after leaving the own invitation", async () => {
      const page = await mountMembers(
        "editor",
        () => ({ left: true }),
        undefined,
        list("editor", north, both("Ben", true)),
      );
      await page.press("Property verlassen");
      expect(page.text()).toContain("Du behältst den Zugriff über Team Nord.");
      expect(page.text()).not.toContain(
        "Dein Zugriff auf diese Property endet.",
      );
      await page.press("Einladung beenden");
      expect(writes(page.calls)).toEqual([
        { url: `${BASE}/leave`, method: "POST", body: undefined },
      ]);
      expect(page.navigateTo).not.toHaveBeenCalled();
      expect(page.toast.success).toHaveBeenCalledWith(
        "Deine Einladung ist beendet. Du hast weiter Zugriff über Team Nord.",
      );
    });

    it("says before a hand-over that the property leaves the team", async () => {
      const page = await mountMembers(
        "owner",
        undefined,
        undefined,
        list("owner", north, member("editor", "Ben")),
      );
      await page.press("Eigentum übertragen…");
      expect(page.text()).toContain("Die Property verlässt das Team Nord.");
    });

    it("still shows the direct invitation of somebody who is in the team", async () => {
      const page = await mountMembers(
        "owner",
        undefined,
        undefined,
        list("owner", north, viaTeam("Jana", "viewer")),
      );
      expect(page.text()).toContain("Offen · noch 6 Tage");
    });
  });
});
