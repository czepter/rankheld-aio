/* The owner's weekly report card: on, off, all mails off, a failed load, a
   failed save, who sees it and the jump from the mail. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { useProjectCapabilities } from "../../composables/useProjectCapabilities";
import { germanT } from "../../test/locale-t";
import { loadSfc, vue } from "../../test/load-sfc";
import { findAll, mount, settle, textOf } from "../../test/mount";
import { uiKit } from "../../test/ui-kit";
import type { ProjectRole } from "../../../shared/utils/project-capabilities";

afterEach(() => vi.unstubAllGlobals());

type Report = { enabled: boolean; projectMailsOff: boolean };

async function render({
  role = undefined as ProjectRole | undefined,
  server = { enabled: true, projectMailsOff: false } as Report,
  getStatus = null as number | null,
  putFails = false,
  section = undefined as string | undefined,
} = {}) {
  const state = { server, getStatus };
  const $fetch = vi.fn(
    async (
      _url: string,
      options?: { method?: string; body?: { enabled: boolean } },
    ) => {
      if (options?.method === "PUT") {
        if (putFails) throw new Error("offline");
        state.server = { ...state.server, enabled: options.body!.enabled };
      } else if (state.getStatus) {
        throw Object.assign(new Error("no"), { statusCode: state.getStatus });
      }
      return { ...state.server };
    },
  );
  /* Like Nuxt: a failed request empties the data and sets the error. */
  const useAsyncData = (
    _key: string,
    handler: () => Promise<Report>,
    options: { immediate: boolean },
  ) => {
    const data = vue.ref<Report>();
    const error = vue.ref<unknown>(null);
    const refresh = async () => {
      try {
        data.value = await handler();
        error.value = null;
      } catch (failure) {
        data.value = undefined;
        error.value = failure;
      }
    };
    if (options.immediate) void refresh();
    return { data, error, refresh };
  };
  const focus = vi.fn();
  const scrollIntoView = vi.fn();
  vi.stubGlobal("document", {
    getElementById: () => ({
      scrollIntoView,
      querySelector: (selector: string) =>
        selector === '[role="switch"]' ? { focus } : null,
    }),
  });
  vi.stubGlobal("useRoute", () => ({ params: { project: "p" }, query: {} }));
  vi.stubGlobal("useRequestHeaders", () => ({}));
  vi.stubGlobal("useAsyncData", () => ({
    data: vue.ref({
      projects: [{ id: "p", name: "Shop", ownerName: "Olivia", role }],
    }),
  }));
  const card = await loadSfc("app/components/app/WeeklyReportCard.vue", {
    modules: {
      "~/composables/useProjectCapabilities": { useProjectCapabilities },
    },
    globals: {
      useI18n: () => ({ t: germanT }),
      useRoute: () => ({ query: { section } }),
      useLocalePath: () => (to: string) => to,
      useAsyncData,
      $fetch,
      ref: vue.ref,
      computed: vue.computed,
      watch: vue.watch,
      nextTick: vue.nextTick,
    },
    render: true,
  });
  const root = mount(
    card,
    () => ({ projectId: "p", property: "Shop" }),
    (app) => {
      uiKit(app);
      app.component("RhChip", {
        render(this: { $slots: { default?: () => unknown } }) {
          return vue.h("span", this.$slots.default?.() as never);
        },
      });
      app.component("Button", {
        render(this: { $slots: { default?: () => unknown } }) {
          return vue.h("button", this.$slots.default?.() as never);
        },
      });
      app.config.warnHandler = () => {};
    },
  );
  await settle();
  const toggles = () =>
    findAll(root, (node) => "onUpdate:modelValue" in node.props);
  return {
    root,
    state,
    $fetch,
    focus,
    scrollIntoView,
    text: () => textOf(root),
    toggles,
    alerts: () =>
      findAll(root, (node) => node.props.role === "alert").map(textOf),
    async flip(next: boolean) {
      (toggles()[0]!.props["onUpdate:modelValue"] as (v: boolean) => void)(
        next,
      );
      await settle();
    },
  };
}

describe("weekly report card", () => {
  it("shows it on, then off after switching", async () => {
    const card = await render();
    expect(card.text()).toContain("Jeden Montag um 07:00");
    expect(
      card.toggles()[0]!.props["model-value"] ??
        card.toggles()[0]!.props.modelValue,
    ).toBe(true);

    await card.flip(false);
    expect(card.$fetch).toHaveBeenLastCalledWith(
      "/api/projects/p/weekly-report",
      { method: "PUT", body: { enabled: false } },
    );
    expect(card.text()).toContain("Für Shop kommt kein Wochenbericht.");
    expect(card.text()).toContain("Aus");
  });

  it("shows no switch while all mails are off, but the way to them", async () => {
    const card = await render({
      server: { enabled: true, projectMailsOff: true },
    });
    expect(card.text()).toContain("Pausiert");
    expect(card.text()).toContain("sind gerade alle Mails aus");
    expect(card.toggles()).toHaveLength(0);
    const link = findAll(card.root, (node) => node.tag === "a")[0]!;
    expect(link.props.href).toBe("/project/p/settings/members");
  });

  it("shows a failed load with a retry and no switch", async () => {
    const card = await render({ getStatus: 500 });
    expect(card.alerts()).toEqual([
      "Ob der Wochenbericht an ist, ließ sich nicht laden.",
    ]);
    expect(card.toggles()).toHaveLength(0);

    card.state.getStatus = null;
    const retry = findAll(card.root, (node) => node.tag === "button")[0]!;
    (retry.props.onClick as () => void)();
    await settle();
    expect(card.alerts()).toEqual([]);
    expect(card.toggles()).toHaveLength(1);
  });

  it("says a failed save and reads the state again", async () => {
    const card = await render({ putFails: true });
    card.state.server = { enabled: false, projectMailsOff: false };

    await card.flip(false);
    expect(card.alerts()).toEqual(["Die Änderung ließ sich nicht speichern."]);
    expect(card.text()).toContain("kommt kein Wochenbericht");
  });

  it.each(["editor", "viewer"] as const)(
    "is not drawn for %s and asks nothing",
    async (role) => {
      const card = await render({ role });
      expect(card.text()).toBe("");
      expect(card.$fetch).not.toHaveBeenCalled();
    },
  );

  it.each([403, 404])("is not drawn after a %s", async (getStatus) => {
    const card = await render({ getStatus });
    expect(card.text()).toBe("");
  });

  it("comes into view with the switch focused when the mail linked here", async () => {
    const card = await render({ role: "owner", section: "weekly-report" });
    expect(card.scrollIntoView).toHaveBeenCalledWith({ block: "start" });
    expect(card.focus).toHaveBeenCalledTimes(1);

    await card.flip(false);
    expect(card.focus).toHaveBeenCalledTimes(1);
  });

  it("stays put without that query", async () => {
    const card = await render();
    expect(card.scrollIntoView).not.toHaveBeenCalled();
  });
});
