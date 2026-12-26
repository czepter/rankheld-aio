/* The dialog behind "Teilen": what a create sends, that the address is gone
   after closing, the limit, the revoke step and who gets the button. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { useProjectCapabilities } from "../../composables/useProjectCapabilities";
import { germanT } from "../../test/locale-t";
import { loadSfc, vue as sfcVue } from "../../test/load-sfc";
import {
  click,
  findAll,
  isDisabled,
  mount,
  settle,
  textOf,
} from "../../test/mount";
import { apiError } from "../../utils/analytics-ui";
import { lockedReasonKey } from "../../utils/locked-reason";
import * as shareUtils from "../../utils/share-links";
import * as shareTypes from "../../../shared/types/share";
import type { ProjectRole } from "../../../shared/utils/project-capabilities";
import type { ShareLink } from "../../../shared/types/share";

afterEach(() => vi.unstubAllGlobals());

const URL_ = "https://rankheld.de/s/secret-token";
const BASE = "/api/projects/p/share-links";

const link = (over: Partial<ShareLink> = {}): ShareLink => ({
  cuid: "old",
  view: "serp_keyword",
  areas: null,
  targetLabel: "seo",
  targetId: "k1",
  periodDays: 28,
  locale: "en",
  status: "active",
  createdAt: "2026-11-03T10:00:00.000Z",
  expiresAt: "2027-11-03T10:00:00.000Z",
  lastAccessedAt: null,
  ...over,
});

const slotTo = (tag: string) =>
  sfcVue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        sfcVue.h(tag, slots.default?.()),
  });

const whenOpen = sfcVue.defineComponent({
  props: { open: Boolean },
  setup:
    (props, { slots }) =>
    () =>
      props.open ? sfcVue.h("dialog", slots.default?.()) : null,
});

type Call = { url: string; method: string; body?: unknown };

async function open({
  answer,
  locale = "de",
  view = "serp_keyword",
}: {
  answer?: (call: Call) => unknown;
  locale?: string;
  view?: "serp_keyword" | "project";
} = {}) {
  const calls: Call[] = [];
  const copied: string[] = [];
  const $fetch = vi.fn(
    async (url: string, options: { method?: string; body?: unknown } = {}) => {
      const call = { url, method: options.method ?? "GET", body: options.body };
      calls.push(call);
      const given = answer?.(call);
      if (given !== undefined) return given;
      if (call.method === "POST") {
        return { link: link({ cuid: "new" }), url: URL_ };
      }
      if (call.method === "DELETE") return {};
      return { links: [link(), link({ cuid: "other", targetId: "k2" })] };
    },
  );
  vi.stubGlobal("$fetch", $fetch);

  const globals = {
    useI18n: () => ({ t: germanT, locale: vue.ref(locale) }),
    useLocalePath: () => (to: string) => to,
    useId: () => "id",
    computed: sfcVue.computed,
    ref: sfcVue.ref,
    watch: sfcVue.watch,
    nextTick: sfcVue.nextTick,
    $fetch,
  };
  const modules = {
    "~/utils/analytics-ui": { apiError },
    "~/utils/share-links": shareUtils,
    "~/utils/copy-to-clipboard": {
      copyTextToClipboard: async (text: string) => void copied.push(text),
    },
    "~~/shared/types/share": shareTypes,
    "reka-ui": {
      AlertDialogRoot: whenOpen,
      AlertDialogPortal: slotTo("div"),
      AlertDialogOverlay: slotTo("div"),
      AlertDialogContent: slotTo("div"),
      AlertDialogTitle: slotTo("h2"),
      AlertDialogDescription: slotTo("p"),
      AlertDialogCancel: slotTo("div"),
    },
  };
  const load = (path: string) =>
    loadSfc(path, { modules, globals, render: true });
  const components: Record<string, unknown> = {
    AppShareRevokeDialog: await load(
      "app/components/app/ShareRevokeDialog.vue",
    ),
    AppMemberRemoveDialog: await load(
      "app/components/app/MemberRemoveDialog.vue",
    ),
    Dialog: whenOpen,
    Checkbox: sfcVue.defineComponent({
      props: { modelValue: Boolean },
      emits: ["update:modelValue"],
      setup:
        (props, { emit }) =>
        () =>
          sfcVue.h("button", {
            role: "checkbox",
            "aria-checked": String(props.modelValue),
            onClick: () => emit("update:modelValue", !props.modelValue),
          }),
    }),
    RhButton: slotTo("button"),
    Button: slotTo("button"),
    Input: sfcVue.defineComponent({
      props: { modelValue: { type: String, default: "" } },
      setup: (props) => () => sfcVue.h("input", { value: props.modelValue }),
    }),
    RhSegmented: sfcVue.defineComponent({
      props: {
        modelValue: { type: String, required: true },
        options: { type: Array, required: true },
        label: { type: String, required: true },
      },
      emits: ["update:modelValue"],
      setup:
        (props, { emit }) =>
        () =>
          sfcVue.h(
            "div",
            { role: "group", "aria-label": props.label },
            (props.options as { value: string; label: string }[]).map((item) =>
              sfcVue.h(
                "button",
                {
                  "aria-pressed": String(props.modelValue === item.value),
                  onClick: () => emit("update:modelValue", item.value),
                },
                item.label,
              ),
            ),
          ),
    }),
    NuxtLink: sfcVue.defineComponent({
      props: ["to"],
      setup:
        (props, { slots }) =>
        () =>
          sfcVue.h("a", { href: props.to }, slots.default?.()),
    }),
    Icon: { render: () => null },
    DialogContent: slotTo("div"),
    DialogHeader: slotTo("div"),
    DialogTitle: slotTo("h2"),
  };
  const dialog = await load("app/components/app/ShareDialog.vue");
  const state = sfcVue.ref(true);
  let changed = 0;
  const root = mount(
    dialog,
    () => ({
      open: state.value,
      projectId: "p",
      view,
      targetId: view === "project" ? undefined : "k1",
      onChanged: () => (changed += 1),
      "onUpdate:open": (value: boolean) => (state.value = value),
    }),
    (app) => {
      app.config.warnHandler = () => {};
      for (const [name, component] of Object.entries(components)) {
        app.component(name, component as never);
      }
    },
  );
  await settle();

  const all = (tag: string) => findAll(root, (node) => node.tag === tag);
  return {
    root,
    calls,
    copied,
    state,
    changed: () => changed,
    text: () => textOf(root),
    boxes: () =>
      findAll(root, (node) => node.props.role === "checkbox").map(
        (node) => node.props["aria-checked"],
      ),
    async tick(index: number) {
      const box = findAll(root, (node) => node.props.role === "checkbox");
      (box[index]!.props.onClick as () => void)();
      await settle();
    },
    createDisabled: () =>
      isDisabled(
        all("button").find((node) => textOf(node) === "Link erstellen")!,
      ),
    inputs: () => all("input").map((node) => node.props.value),
    pressed: () =>
      all("button")
        .filter((node) => node.props["aria-pressed"] === "true")
        .map(textOf),
    async press(label: string) {
      click(root, label);
      await settle();
    },
  };
}

const posts = (calls: Call[]) => calls.filter((call) => call.method === "POST");

describe("AppShareDialog", () => {
  it("starts with 90 days, 90 days and the interface language", async () => {
    const dialog = await open({ locale: "en" });
    expect(dialog.pressed()).toEqual([
      "Nur diese Seite",
      "90 Tage",
      "90 Tage",
      "English",
    ]);
    expect(dialog.boxes()).toEqual([]);
    await dialog.press("Link erstellen");
    expect(posts(dialog.calls)).toEqual([
      {
        url: BASE,
        method: "POST",
        body: {
          view: "serp_keyword",
          targetId: "k1",
          periodDays: 90,
          expiresInDays: 90,
          locale: "en",
        },
      },
    ]);
  });

  it("sends the chosen values, no expiry as null", async () => {
    const dialog = await open();
    await dialog.press("365 Tage");
    await dialog.press("Ohne Ablauf");
    await dialog.press("English");
    await dialog.press("Link erstellen");
    expect(posts(dialog.calls)[0]!.body).toMatchObject({
      periodDays: 365,
      expiresInDays: null,
      locale: "en",
    });
  });

  it("lists the open links of this page only", async () => {
    const dialog = await open();
    expect(dialog.text()).toContain("Links zu dieser Seite");
    expect(dialog.text().match(/28 Tage · English/g)).toHaveLength(1);
  });

  it("creates one link on a double click", async () => {
    let finish: (value: unknown) => void = () => {};
    const dialog = await open({
      answer: (call) =>
        call.method === "POST"
          ? new Promise((resolve) => (finish = resolve))
          : undefined,
    });
    click(dialog.root, "Link erstellen");
    click(dialog.root, "Link erstellen");
    finish({ link: link({ cuid: "new" }), url: URL_ });
    await settle();
    expect(posts(dialog.calls)).toHaveLength(1);
  });

  it("lists a new link once when the list already holds it", async () => {
    const made = link({ cuid: "new", periodDays: 365 });
    const dialog = await open({
      answer: (call) =>
        call.method === "GET"
          ? { links: [made, link()] }
          : { link: made, url: URL_ },
    });
    await dialog.press("Link erstellen");
    expect(dialog.text().match(/365 Tage · /g)).toHaveLength(1);
  });

  it("shows and copies the address, and forgets it on close", async () => {
    const dialog = await open();
    await dialog.press("Link erstellen");
    expect(dialog.inputs()).toEqual([URL_]);
    expect(dialog.text()).toContain("Die Adresse wird nur jetzt angezeigt.");
    await dialog.press("Kopieren");
    expect(dialog.copied).toEqual([URL_]);
    expect(dialog.text()).toContain("Adresse kopiert");

    await dialog.press("Fertig");
    expect(dialog.state.value).toBe(false);
    dialog.state.value = true;
    await settle();
    expect(dialog.inputs()).toEqual([]);
    expect(dialog.text()).toContain("Teilen");
    expect(dialog.text()).not.toContain("Link erstellt");
    expect(dialog.text()).not.toContain("secret-token");
  });

  it("does not show an address that arrives after closing", async () => {
    let finish: (value: unknown) => void = () => {};
    const dialog = await open({
      answer: (call) =>
        call.method === "POST"
          ? new Promise((resolve) => (finish = resolve))
          : undefined,
    });
    click(dialog.root, "Link erstellen");
    dialog.state.value = false;
    await settle();
    dialog.state.value = true;
    await settle();
    finish({ link: link({ cuid: "new" }), url: URL_ });
    await settle();
    expect(dialog.inputs()).toEqual([]);
    /* The reopened dialog asks again, so the new link can be revoked. */
    expect(dialog.calls.map((call) => call.method)).toEqual([
      "GET",
      "POST",
      "GET",
      "GET",
    ]);
  });

  it("names the limit and leads to the settings page", async () => {
    const dialog = await open({
      answer: (call) => {
        if (call.method !== "POST") return undefined;
        throw Object.assign(new Error("limit"), {
          statusCode: 409,
          data: { data: { code: "share_link_limit", limit: 50 } },
        });
      },
    });
    await dialog.press("Link erstellen");
    expect(dialog.text()).toContain("schon 50 offene Links");
    const links = findAll(dialog.root, (node) => node.tag === "a");
    expect(links[0]!.props.href).toBe("/project/p/settings/sharing");
  });

  it("says that a create failed", async () => {
    const dialog = await open({
      answer: (call) => {
        if (call.method === "POST") throw new Error("down");
        return undefined;
      },
    });
    await dialog.press("Link erstellen");
    expect(dialog.text()).toContain("Der Link wurde nicht erstellt.");
    expect(dialog.inputs()).toEqual([]);
  });

  it("offers a retry when the list does not load", async () => {
    let broken = true;
    const dialog = await open({
      answer: (call) => {
        if (call.method === "GET" && broken) throw new Error("down");
        return undefined;
      },
    });
    expect(dialog.text()).toContain("Die Links konnten nicht geladen werden.");
    broken = false;
    await dialog.press("Erneut versuchen");
    expect(dialog.text()).toContain("Links zu dieser Seite");
  });

  it("revokes only after the question", async () => {
    const dialog = await open();
    await dialog.press("Widerrufen");
    expect(dialog.calls.some((call) => call.method === "DELETE")).toBe(false);
    expect(dialog.text()).toContain(
      "Die Adresse funktioniert sofort nicht mehr.",
    );
    /* The row's button and the confirming one share their label. */
    const confirm = findAll(dialog.root, (node) => node.tag === "button")
      .filter((node) => textOf(node) === "Widerrufen")
      .at(-1)!;
    (confirm.props.onClick as () => void)();
    await settle();
    expect(dialog.calls.at(-1)).toMatchObject({
      url: `${BASE}/old`,
      method: "DELETE",
    });
    expect(dialog.text()).not.toContain("28 Tage · English");
  });
});

describe("AppShareDialog for the project", () => {
  const whole = link({
    cuid: "whole",
    view: "project",
    areas: ["onpage", "serp_tracking"],
    targetId: null,
    targetLabel: null,
  });
  const answer = (call: Call) =>
    call.method === "GET"
      ? { links: [link(), whole] }
      : { link: { ...whole, cuid: "new" }, url: URL_ };

  it("offers the areas and sends the ticked ones without a target", async () => {
    const dialog = await open({ answer });
    await dialog.press("Projekt");
    expect(dialog.text()).toMatch(
      /SERP Tracking .*OnPage .*Search Performance Klicks/,
    );
    expect(dialog.boxes()).toEqual(["true", "true", "false"]);
    await dialog.tick(1);
    await dialog.tick(2);
    await dialog.press("Link erstellen");
    expect(posts(dialog.calls)[0]!.body).toEqual({
      view: "project",
      areas: ["serp_tracking", "search_performance"],
      periodDays: 90,
      expiresInDays: 90,
      locale: "de",
    });
    expect(dialog.inputs()).toEqual([URL_]);
    expect(dialog.changed()).toBe(1);
  });

  it("creates nothing without an area", async () => {
    const dialog = await open({ answer });
    await dialog.press("Projekt");
    await dialog.tick(0);
    await dialog.tick(1);
    expect(dialog.createDisabled()).toBe(true);
    await dialog.press("Link erstellen");
    expect(posts(dialog.calls)).toEqual([]);
    /* The page alone needs no area. */
    await dialog.press("Nur diese Seite");
    expect(dialog.createDisabled()).toBe(false);
  });

  it("lists the links of the chosen content", async () => {
    const dialog = await open({ answer });
    expect(dialog.text()).toContain("Links zu dieser Seite");
    expect(dialog.text()).not.toContain("SERP Tracking, OnPage");
    await dialog.press("Projekt");
    expect(dialog.text()).toContain("Links zum Projekt");
    expect(dialog.text()).toContain("SERP Tracking, OnPage · 28 Tage");
    expect(dialog.text().match(/28 Tage · /g)).toHaveLength(1);
  });

  it("has no choice of content when opened for the project", async () => {
    const dialog = await open({ answer, view: "project" });
    expect(dialog.text()).toContain("Projekt teilen");
    expect(dialog.text()).not.toContain("Nur diese Seite");
    expect(dialog.boxes()).toEqual(["true", "true", "false"]);
    expect(dialog.text()).toContain("Links zum Projekt");
  });

  it("starts again with the page and the default areas", async () => {
    const dialog = await open({ answer });
    await dialog.press("Projekt");
    await dialog.tick(2);
    dialog.state.value = false;
    await settle();
    dialog.state.value = true;
    await settle();
    expect(dialog.boxes()).toEqual([]);
    await dialog.press("Projekt");
    expect(dialog.boxes()).toEqual(["true", "true", "false"]);
  });
});

describe("AppShareButton", () => {
  async function render(role: ProjectRole | undefined) {
    vi.stubGlobal("useRoute", () => ({ params: { project: "p" }, query: {} }));
    vi.stubGlobal("useRequestHeaders", () => ({}));
    vi.stubGlobal("useAsyncData", () => ({
      data: vue.ref({
        projects: [{ id: "p", name: "Shop", ownerName: "Olivia", role }],
      }),
    }));
    const globals = {
      useI18n: () => ({ t: germanT }),
      useId: () => "reason",
      useReturnFocus: () => {},
      computed: sfcVue.computed,
      ref: sfcVue.ref,
    };
    const locked = await loadSfc("app/components/app/LockedAction.vue", {
      modules: { "~/utils/locked-reason": { lockedReasonKey } },
      globals,
      render: true,
    });
    const gate = await loadSfc("app/components/app/CapabilityGate.vue", {
      modules: {
        "~/composables/useProjectCapabilities": { useProjectCapabilities },
      },
      globals,
      render: true,
    });
    const button = await loadSfc("app/components/app/ShareButton.vue", {
      globals,
      render: true,
    });
    return mount(
      button,
      () => ({ projectId: "p", view: "serp_overview" }),
      (app) => {
        app.config.globalProperties.$t = germanT as never;
        app.config.warnHandler = () => {};
        app.component("AppCapabilityGate", gate as never);
        app.component("AppLockedAction", locked as never);
        app.component("AppShareDialog", { render: () => null });
        app.component("RhButton", slotTo("button"));
        for (const name of ["Popover", "PopoverTrigger", "PopoverContent"]) {
          app.component(name, slotTo("div"));
        }
        app.component("Icon", { render: () => null });
      },
    );
  }

  it.each([undefined, "owner"] as const)("is a button for %s", async (role) => {
    const root = await render(role);
    const [button] = findAll(root, (node) => node.tag === "button");
    expect(textOf(button!)).toBe("Teilen");
    expect(button!.props["aria-disabled"]).toBeUndefined();
  });

  /* RANKH-137: a role without share.manage could only fill the dialog and
     get refused, so it sees no button at all, not even a locked one. */
  it.each(["editor", "viewer"] as const)(
    "draws no button for %s",
    async (role) => {
      const root = await render(role);
      expect(findAll(root, (node) => node.tag === "button")).toEqual([]);
      expect(textOf(root)).not.toContain("Teilen");
    },
  );
});
