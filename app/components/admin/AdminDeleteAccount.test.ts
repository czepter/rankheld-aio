/* The admin's account deletion: show what gets lost, ask for the e-mail
   address, follow the run and offer a retry. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { englishT, germanT } from "../../test/locale-t";
import { loadSfc, vue as sfcVue } from "../../test/load-sfc";
import {
  click,
  findAll,
  isDisabled,
  mount,
  settle,
  textOf,
  typeInto,
} from "../../test/mount";
import { uiKit } from "../../test/ui-kit";

const USER = "/api/admin/users/u1";

const impact = {
  projects: 3,
  keywords: 1200,
  connections: {
    searchConsole: 2,
    analytics: 0,
    bing: 1,
    analyticsTokens: 0,
  },
  memberships: 4,
  apiKeys: 5,
};

const deletion = (over: Record<string, unknown> = {}) => ({
  status: "running",
  step: null,
  projectsTotal: 3,
  projectsDeleted: 1,
  googleRevoked: 0,
  googleRevokeFailed: 0,
  lastError: null,
  requestedAt: 1,
  finishedAt: null,
  ...over,
});

const box = (tag: string) =>
  sfcVue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        sfcVue.h(tag, slots.default?.()),
  });

type Fetch = (url: string, options?: { method?: string }) => Promise<unknown>;

async function open(
  current: ReturnType<typeof deletion> | null = null,
  answer: Fetch = async () => ({ deletion: deletion() }),
  { loaded = impact, locale = "de" as "de" | "en" } = {},
) {
  const t = locale === "de" ? germanT : englishT;
  const fetch = vi.fn(answer);
  const toast = { success: vi.fn(), error: vi.fn() };
  const component = await loadSfc(
    "app/components/admin/AdminDeleteAccount.vue",
    {
      globals: {
        ref: sfcVue.ref,
        computed: sfcVue.computed,
        watch: sfcVue.watch,
        onMounted: sfcVue.onMounted,
        onBeforeUnmount: sfcVue.onBeforeUnmount,
        useI18n: () => ({ t, locale: vue.ref(locale) }),
        useNuxtApp: () => ({ $toast: toast }),
        useLocalePath: () => (path: string) => path,
        useFetch: async () => ({
          data: sfcVue.ref({ impact: loaded, deletion: current }),
          error: sfcVue.ref(null),
          refresh: vi.fn(),
        }),
        $fetch: fetch,
      },
      render: true,
    },
  );
  const root = mount(
    {
      render: () =>
        sfcVue.h(sfcVue.Suspense, null, {
          default: () =>
            sfcVue.h(component, { userId: "u1", email: "Max@Example.com" }),
        }),
    },
    () => ({}),
    (app) => {
      uiKit(app);
      app.config.globalProperties.$t = t as never;
      for (const name of [
        "DialogContent",
        "DialogHeader",
        "DialogTitle",
        "DialogDescription",
        "DialogFooter",
        "Field",
        "FieldLabel",
      ]) {
        app.component(name, box("div"));
      }
      app.component("Dialog", {
        props: { open: Boolean },
        setup:
          (
            props: { open?: boolean },
            { slots }: { slots: { default?: () => unknown } },
          ) =>
          () =>
            props.open ? sfcVue.h("div", slots.default?.() as never) : null,
      });
      app.component("Button", box("button"));
      app.component("Spinner", box("span"));
      app.component("Input", {
        props: { modelValue: { type: String, default: "" } },
        emits: ["update:modelValue"],
        setup:
          (
            props: { modelValue?: string },
            { emit }: { emit: (name: "update:modelValue", v: string) => void },
          ) =>
          () =>
            sfcVue.h("input", {
              value: props.modelValue,
              "onUpdate:modelValue": (value: string) =>
                emit("update:modelValue", value),
            }),
      });
    },
  );
  await settle();
  const buttons = () => findAll(root, (node) => node.tag === "button");
  return {
    root,
    fetch,
    toast,
    text: () => textOf(root).replace(/\s/g, " "),
    /* The dialog's button carries the same label as the one in the row. */
    confirm: () => buttons().find((node) => node.props.type === "submit")!,
    async openDialog() {
      click(root, t("admin.user.deletion.title"));
      await settle();
    },
    async type(value: string) {
      typeInto(findAll(root, (node) => node.tag === "input")[0]!, value);
      await settle();
    },
    async submit() {
      const form = findAll(root, (node) => node.tag === "form")[0]!;
      (form.props.onSubmit as (event: object) => void)({
        preventDefault: () => {},
      });
      await settle();
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("AdminDeleteAccount", () => {
  it("lists what gets lost and leaves out empty connections", async () => {
    const row = await open();
    await row.openDialog();

    expect(row.text()).toContain("Projekte 3");
    expect(row.text()).toContain("Getrackte Keywords 1.200");
    expect(row.text()).toContain("Search Console: 2, Bing: 1");
    expect(row.text()).not.toContain("Analytics-Token");
    expect(row.text()).toContain("Diese Projekte bleiben. 4");
    expect(row.text()).toContain("API-Schlüssel 5");
  });

  const google = (searchConsole: number, analytics: number) => ({
    ...impact,
    connections: { searchConsole, analytics, bing: 1, analyticsTokens: 2 },
  });
  const SHARED_DE =
    "Andere Rankheld-Konten mit demselben Google-Konto verlieren ebenfalls den Zugriff und müssen es neu verbinden.";
  const SHARED_EN =
    "Other Rankheld accounts using the same Google account also lose access and need to reconnect it.";

  it.each([
    ["Search Console", google(1, 0)],
    ["Analytics", google(0, 1)],
  ])(
    "warns that other accounts on the same Google account lose access (%s)",
    async (_kind, loaded) => {
      const row = await open(null, undefined, { loaded });
      await row.openDialog();

      expect(row.text()).toContain(SHARED_DE);
      /* Among the losses, before the address field. */
      expect(row.text().indexOf(SHARED_DE)).toBeGreaterThan(
        row.text().indexOf("API-Schlüssel 5"),
      );
      expect(row.text().indexOf(SHARED_DE)).toBeLessThan(
        row.text().indexOf("zur Bestätigung eingeben"),
      );
    },
  );

  it("warns in English as well", async () => {
    const row = await open(null, undefined, {
      loaded: google(1, 0),
      locale: "en",
    });
    await row.openDialog();

    expect(row.text()).toContain(SHARED_EN);
  });

  it.each(["de", "en"] as const)(
    "has no Google warning without a Google connection (%s)",
    async (locale) => {
      const row = await open(null, undefined, { loaded: google(0, 0), locale });
      await row.openDialog();

      expect(row.text()).toContain("Bing: 1");
      expect(row.text()).not.toContain(SHARED_DE);
      expect(row.text()).not.toContain(SHARED_EN);
    },
  );

  it("keeps the confirm button disabled until the address matches", async () => {
    const row = await open();
    await row.openDialog();
    expect(isDisabled(row.confirm())).toBe(true);

    await row.type("max@example.co");
    expect(isDisabled(row.confirm())).toBe(true);
    await row.submit();
    expect(row.fetch).not.toHaveBeenCalled();

    await row.type("  max@example.com ");
    expect(isDisabled(row.confirm())).toBe(false);
  });

  it("sends the address and shows the progress", async () => {
    const row = await open();
    await row.openDialog();
    await row.type(" max@example.com ");
    await row.submit();

    expect(row.fetch.mock.calls).toEqual([
      [USER, { method: "DELETE", body: { confirmEmail: "max@example.com" } }],
    ]);
    expect(row.text()).toContain("Wird gelöscht");
    expect(row.text()).toContain("Projekte: 1 / 3");
  });

  it("shows a refused address inside the dialog", async () => {
    const row = await open(null, async () => {
      throw { statusCode: 422, statusMessage: "confirmation_mismatch" };
    });
    await row.openDialog();
    await row.type("max@example.com");
    await row.submit();

    expect(row.text()).toContain("Die E-Mail-Adresse stimmt nicht.");
    expect(row.toast.error).not.toHaveBeenCalled();
  });

  it("reports any other refusal as a toast", async () => {
    const row = await open(null, async () => {
      throw { statusCode: 400, statusMessage: "Cannot delete yourself" };
    });
    await row.openDialog();
    await row.type("max@example.com");
    await row.submit();

    expect(row.toast.error).toHaveBeenCalledWith("Löschen fehlgeschlagen", {
      description: "Cannot delete yourself",
    });
  });

  it("polls every two seconds until done", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const done = { impact: null, deletion: deletion({ status: "done" }) };
    const fetch = vi.fn(async () => done);
    const row = await open(deletion(), fetch);

    expect(fetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    await vi.advanceTimersByTimeAsync(4000);

    expect(fetch.mock.calls).toEqual([[`${USER}/deletion`]]);
    expect(row.text()).toContain("Konto gelöscht");
  });

  it("warns when Google access could not be revoked", async () => {
    const row = await open(deletion({ status: "done", googleRevokeFailed: 1 }));

    expect(row.text()).toContain("Drittanbieter-Zugriff");
    expect(row.text()).toContain("Zur Benutzerliste");
  });

  it("does not warn when everything was revoked", async () => {
    const row = await open(deletion({ status: "done" }));

    expect(row.text()).not.toContain("Drittanbieter-Zugriff");
  });

  it("offers a retry after a failure", async () => {
    const row = await open(
      deletion({ status: "failed", lastError: "queue unreachable" }),
      async () => ({ deletion: deletion({ status: "pending" }) }),
    );
    expect(row.text()).toContain("queue unreachable");

    click(row.root, "Erneut versuchen");
    await settle();

    expect(row.fetch.mock.calls[0]).toEqual([
      `${USER}/deletion/retry`,
      { method: "POST" },
    ]);
    expect(row.text()).toContain("Wird gelöscht");
  });
});
