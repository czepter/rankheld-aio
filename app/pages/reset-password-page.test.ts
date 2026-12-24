/* /reset-password: a used or expired link shows a way to a new one. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { germanT } from "../test/locale-t";
import { loadSfc, vue } from "../test/load-sfc";
import { findAll, mount, settle, textOf } from "../test/mount";
import { uiKit } from "../test/ui-kit";
import * as authError from "../utils/auth-error";
import * as authSchemas from "../utils/auth-schemas";

const EXPIRED = "Dieser Link ist abgelaufen oder wurde schon benutzt.";

afterEach(() => vi.unstubAllGlobals());

const box = (tag: string) =>
  vue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        vue.h(tag, slots.default?.()),
  });

async function open(
  query: Record<string, string>,
  error: null | { code?: string; status?: number; message?: string } = null,
) {
  const resetPassword = vi.fn(async () => ({ error }));
  const toast = { success: vi.fn(), error: vi.fn() };
  const page = await loadSfc("app/pages/reset-password.vue", {
    modules: {
      zod: { z },
      "~/utils/auth-error": authError,
      "~/utils/auth-schemas": authSchemas,
    },
    globals: {
      definePageMeta: () => {},
      useRoute: () => ({ query }),
      useRouter: () => ({ push: vi.fn() }),
      useLocalePath: () => (to: string) => to,
      useAuth: () => ({ client: { resetPassword } }),
      useNuxtApp: () => ({ $toast: toast }),
      useI18n: () => ({ t: germanT }),
      toTypedSchema: (schema: unknown) => schema,
      useForm: () => ({
        handleSubmit: (fn: (values: object) => unknown) => () =>
          fn({ password: "long-enough", confirm: "long-enough" }),
      }),
      ref: vue.ref,
      computed: vue.computed,
      nextTick: vue.nextTick,
    },
    render: true,
  });
  const root = mount(
    page,
    () => ({}),
    (app) => {
      uiKit(app);
      app.config.warnHandler = () => {};
      for (const name of ["Field", "FieldLabel", "Input"]) {
        app.component(name, box("div"));
      }
      app.component("Button", box("span"));
      app.component(
        "VeeField",
        vue.defineComponent({
          setup:
            (_props, { slots }) =>
            () =>
              slots.default?.({ field: {}, errors: [] }),
        }),
      );
    },
  );
  const all = (tag: string) => findAll(root, (node) => node.tag === tag);
  return {
    resetPassword,
    toast,
    text: () => textOf(root),
    forms: () => all("form"),
    links: () => all("a").map((link) => link.props.href),
    async submit() {
      (all("form")[0]!.props.onSubmit as () => void)();
      await settle();
    },
  };
}

describe("/reset-password", () => {
  it.each([{ error: "INVALID_TOKEN" }, {} as Record<string, string>])(
    "offers a new link instead of the form for %j",
    async (query) => {
      const page = await open(query);
      expect(page.text()).toContain(EXPIRED);
      expect(page.text()).toContain("Neuen Link anfordern");
      expect(page.links()).toEqual(["/forgot-password"]);
      expect(page.forms()).toEqual([]);
    },
  );

  it("switches to it when the link runs out before submitting", async () => {
    const page = await open(
      { token: "tok" },
      { code: "INVALID_TOKEN", status: 400, message: "Invalid token" },
    );
    expect(page.text()).not.toContain(EXPIRED);
    await page.submit();
    expect(page.text()).toContain(EXPIRED);
    expect(page.forms()).toEqual([]);
    expect(page.toast.error).not.toHaveBeenCalled();
  });

  it("keeps the form for another refusal", async () => {
    const page = await open({ token: "tok" }, { status: 429 });
    await page.submit();
    expect(page.forms()).toHaveLength(1);
    expect(page.toast.error).toHaveBeenCalledWith(expect.any(String), {
      description: germanT("auth.errors.tooManyRequests"),
    });
  });
});
