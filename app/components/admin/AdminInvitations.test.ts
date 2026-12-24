/* The admin's invitations: create, copy, revoke and the switch. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { germanT } from "../../test/locale-t";
import { loadSfc, vue as sfcVue } from "../../test/load-sfc";
import {
  click,
  findAll,
  mount,
  settle,
  textOf,
  typeInto,
} from "../../test/mount";
import { selectKit } from "../../test/select-kit";
import { uiKit } from "../../test/ui-kit";
import { parseBudgetInput } from "../../utils/account-tracking";
import { apiError } from "../../utils/analytics-ui";
import * as tracking from "../../../shared/utils/account-tracking";
import * as instanceSettings from "../../../shared/utils/instance-settings";
import * as quota from "../../../shared/utils/measurement-quota";
import * as serpDepth from "../../../shared/utils/serp-depth";

afterEach(() => vi.unstubAllGlobals());

const URL = "https://app.example/register#invite=abc";

const box = (tag: string) =>
  sfcVue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        sfcVue.h(tag, slots.default?.()),
  });

async function render(
  file: string,
  props: Record<string, unknown>,
  $fetch: ReturnType<typeof vi.fn>,
  listeners: Record<string, unknown> = {},
) {
  const toast = { success: vi.fn(), error: vi.fn() };
  const copied = vi.fn(async (_text: string) => {});
  const load = (name: string) =>
    loadSfc(`app/components/admin/${name}.vue`, {
      modules: {
        "~/utils/account-tracking": { parseBudgetInput },
        "~/utils/analytics-ui": { apiError },
        "~/utils/copy-to-clipboard": { copyTextToClipboard: copied },
        "~~/shared/utils/account-tracking": tracking,
        "~~/shared/utils/measurement-quota": quota,
        "~~/shared/utils/instance-settings": instanceSettings,
        "~~/shared/utils/serp-depth": serpDepth,
      },
      globals: {
        ref: sfcVue.ref,
        watch: sfcVue.watch,
        useId: () => "id",
        useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
        useNuxtApp: () => ({ $toast: toast }),
        useLocalePath: () => (to: string) => to,
        useAsyncData: async (
          _key: string,
          handler: () => Promise<unknown>,
        ) => ({
          data: sfcVue.ref(await handler()),
          error: sfcVue.ref(null),
          refresh: vi.fn(),
        }),
        $fetch,
      },
      render: true,
    });
  const component = await load(file);
  /* The generic switch the invite-only one is built on. */
  const settingSwitch = await load("AdminSettingSwitch");
  const root = mount(
    {
      render: () =>
        sfcVue.h(sfcVue.Suspense, null, {
          default: () => sfcVue.h(component, { ...props, ...listeners }),
        }),
    },
    () => ({}),
    (app) => {
      uiKit(app);
      app.config.warnHandler = () => {};
      app.component("AdminSettingSwitch", settingSwitch);
      app.component("Button", box("button"));
      selectKit(app);
      app.component("Input", {
        props: { modelValue: { type: String, default: "" } },
        emits: ["update:modelValue"],
        setup:
          (
            p: { modelValue?: string },
            { emit }: { emit: (n: "update:modelValue", v: string) => void },
          ) =>
          () =>
            sfcVue.h("input", {
              value: p.modelValue,
              "onUpdate:modelValue": (v: string) =>
                emit("update:modelValue", v),
            }),
      });
      app.component("Switch", {
        props: { modelValue: Boolean },
        emits: ["update:modelValue"],
        setup:
          (
            p: { modelValue?: boolean },
            { emit }: { emit: (n: "update:modelValue", v: boolean) => void },
          ) =>
          () =>
            sfcVue.h("switch", {
              checked: p.modelValue,
              onClick: () => emit("update:modelValue", !p.modelValue),
            }),
      });
      /* The dialog as far as its question and its confirming button. */
      app.component("AppMemberRemoveDialog", {
        props: ["open", "confirmLabel", "error"],
        emits: ["confirm"],
        setup:
          (
            p: { open?: boolean; confirmLabel?: string; error?: string },
            { emit }: { emit: (n: "confirm") => void },
          ) =>
          () =>
            p.open
              ? sfcVue.h("dialog", [
                  p.error,
                  sfcVue.h("button", { onClick: () => emit("confirm") }, [
                    "Bestätigen",
                  ]),
                ])
              : null,
      });
    },
  );
  await settle();
  const all = (tag: string) => findAll(root, (node) => node.tag === tag);
  return {
    root,
    toast,
    copied,
    all,
    text: () => textOf(root),
    async press(label: string) {
      click(root, label);
      await settle();
    },
  };
}

describe("creating an invitation", () => {
  const submit = async (page: Awaited<ReturnType<typeof render>>) => {
    (page.all("form")[0]!.props.onSubmit as (event: object) => void)({
      preventDefault() {},
    });
    await settle();
  };

  it("shows the link once and copies it", async () => {
    const $fetch = vi.fn(async () => ({ url: URL }));
    const created = vi.fn();
    const page = await render("AdminInvitationCreate", {}, $fetch, {
      onCreated: created,
    });
    typeInto(page.all("input")[0]!, " Jana ");
    typeInto(page.all("input")[2]!, "2,50");
    await submit(page);
    expect($fetch).toHaveBeenCalledWith("/api/admin/invitations", {
      method: "POST",
      body: {
        note: "Jana",
        weeklyMeasurements: 70,
        monthlySpendUsd: 2.5,
        serpDepth: serpDepth.INVITATION_SERP_DEPTH,
      },
    });
    expect(created).toHaveBeenCalled();
    expect(page.all("input")[3]!.props.value).toBe(URL);
    expect(page.text()).toContain("Der Link wird nur jetzt angezeigt.");
    await page.press("Kopieren");
    expect(page.copied).toHaveBeenCalledWith(URL);
    expect(page.text()).toContain("Kopiert");
  });

  it("preselects the start depth and sends a changed one", async () => {
    const $fetch = vi.fn(async () => ({ url: URL }));
    const page = await render("AdminInvitationCreate", {}, $fetch);
    const select = () => page.all("select-stub")[0]!;
    expect(select().props.value).toBe(String(serpDepth.INVITATION_SERP_DEPTH));
    (select().props.onPick as (value: string) => void)("100");
    typeInto(page.all("input")[0]!, "Jana");
    await submit(page);
    expect($fetch).toHaveBeenCalledWith("/api/admin/invitations", {
      method: "POST",
      body: expect.objectContaining({ serpDepth: 100 }),
    });
  });

  it("refuses bad fields without a request", async () => {
    const $fetch = vi.fn();
    const page = await render("AdminInvitationCreate", {}, $fetch);
    typeInto(page.all("input")[1]!, "1.5");
    typeInto(page.all("input")[2]!, "");
    await submit(page);
    expect($fetch).not.toHaveBeenCalled();
    expect(page.text()).toContain("Bitte gib eine Notiz");
    expect(page.text()).toContain("eine ganze Zahl");
    expect(page.text()).toContain("einen Betrag");
  });
});

describe("the invitation list", () => {
  const invitation = (over: Record<string, unknown>) => ({
    cuid: "c1",
    note: "Jana",
    weeklyMeasurements: 70,
    monthlySpendUsd: 1,
    serpDepth: null,
    status: "open",
    createdAt: "2026-12-01T00:00:00.000Z",
    expiresAt: "2026-12-15T00:00:00.000Z",
    usedAt: null,
    revokedAt: null,
    account: null,
    ...over,
  });

  it("revokes only after the question", async () => {
    const $fetch = vi.fn(async () => ({}));
    const changed = vi.fn();
    const page = await render(
      "AdminInvitationList",
      { invitations: [invitation({})] },
      $fetch,
      { onChanged: changed },
    );
    await page.press("Widerrufen");
    expect($fetch).not.toHaveBeenCalled();
    await page.press("Bestätigen");
    expect($fetch).toHaveBeenCalledWith("/api/admin/invitations/c1/revoke", {
      method: "POST",
    });
    expect(changed).toHaveBeenCalled();
  });

  it("links the account and offers no revoke for a used one", async () => {
    const page = await render(
      "AdminInvitationList",
      {
        invitations: [
          invitation({
            status: "used",
            usedAt: "2026-12-02T00:00:00.000Z",
            account: { id: "u1", name: "Jana", email: "j@example.com" },
          }),
        ],
      },
      vi.fn(),
    );
    expect(page.all("a")[0]!.props.href).toBe("/admin/users/u1");
    expect(page.all("button")).toEqual([]);
  });

  it("shows a depth only where the invitation has one", async () => {
    const list = (serpDepth: number | null) =>
      render(
        "AdminInvitationList",
        { invitations: [invitation({ serpDepth })] },
        vi.fn(),
      );
    expect((await list(50)).text()).toContain("Top 50");
    expect((await list(null)).text()).not.toContain("Top ");
  });

  it("says that there are none", async () => {
    const page = await render(
      "AdminInvitationList",
      { invitations: [] },
      vi.fn(),
    );
    expect(page.text()).toContain("Noch keine Einladungen.");
  });
});

describe("the switch", () => {
  const settings = { values: { "registration.inviteOnly": true } };

  it("saves, and goes back when that fails", async () => {
    let broken = false;
    const $fetch = vi.fn(
      async (_url: string, options?: { method?: string }) => {
        if (options?.method === "PATCH" && broken) throw new Error("no");
        return settings;
      },
    );
    const page = await render("AdminInviteOnlySwitch", {}, $fetch);
    const control = () => page.all("switch")[0]!;
    const flip = async () => {
      (control().props.onClick as () => void)();
      await settle();
    };
    await flip();
    expect($fetch).toHaveBeenLastCalledWith("/api/admin/settings", {
      method: "PATCH",
      body: { "registration.inviteOnly": false },
    });
    expect(control().props.checked).toBe(false);

    broken = true;
    await flip();
    expect(control().props.checked).toBe(false);
    expect(page.toast.error).toHaveBeenCalled();
  });
});

describe("the analytics switch", () => {
  const setting = {
    settingKey: "analytics.connectForEveryone",
    label: "Alle Nutzer dürfen Analytics verbinden",
  };

  it("starts off, saves its key and goes back when that fails", async () => {
    let broken = false;
    const $fetch = vi.fn(
      async (_url: string, options?: { method?: string }) => {
        if (options?.method === "PATCH" && broken) throw new Error("no");
        return { values: { "analytics.connectForEveryone": false } };
      },
    );
    const page = await render("AdminSettingSwitch", setting, $fetch);
    const control = () => page.all("switch")[0]!;
    const flip = async () => {
      (control().props.onClick as () => void)();
      await settle();
    };

    expect(page.text()).toContain(setting.label);
    expect(control().props.checked).toBe(false);
    await flip();
    expect($fetch).toHaveBeenLastCalledWith("/api/admin/settings", {
      method: "PATCH",
      body: { "analytics.connectForEveryone": true },
    });
    expect(control().props.checked).toBe(true);

    broken = true;
    await flip();
    expect(control().props.checked).toBe(true);
    expect(page.toast.error).toHaveBeenCalled();
  });
});
