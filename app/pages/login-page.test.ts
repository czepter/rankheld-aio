/* /login: its messages, and the legal pages before anyone signs in. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { germanT } from "../test/locale-t";
import { loadSfc, vue } from "../test/load-sfc";
import { findAll, mount, settle } from "../test/mount";
import { uiKit } from "../test/ui-kit";
import * as authError from "../utils/auth-error";
import * as authSchemas from "../utils/auth-schemas";

afterEach(() => vi.unstubAllGlobals());

const box = (tag: string) =>
  vue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        vue.h(tag, slots.default?.()),
  });

async function open({
  imprint = "",
  privacy = "",
  error = null as null | { code: string; status: number; message: string },
  query = {} as Record<string, string>,
  signedIn = false,
} = {}) {
  const router = { push: vi.fn(), replace: vi.fn() };
  const toast = { error: vi.fn() };
  const legal = await loadSfc("app/components/app/LegalLinks.vue", {
    globals: {
      useI18n: () => ({ t: germanT }),
      useRuntimeConfig: () => ({
        public: { legalImprintUrl: imprint, legalPrivacyUrl: privacy },
      }),
    },
    render: true,
  });
  const page = await loadSfc("app/pages/login.vue", {
    modules: {
      zod: { z },
      "~/components/ui/switch": { Switch: box("button") },
      "~/utils/auth-error": authError,
      "~/utils/auth-schemas": authSchemas,
    },
    globals: {
      definePageMeta: () => {},
      useAuth: () => ({
        signIn: { email: async () => ({ error }) },
        isAuthenticated: vue.ref(signedIn),
      }),
      useRouter: () => router,
      useRoute: () => ({ query }),
      useLocalePath: () => (to: string) => to,
      useNuxtApp: () => ({ $toast: toast }),
      useI18n: () => ({ t: germanT }),
      toTypedSchema: (schema: unknown) => schema,
      useForm: () => ({
        handleSubmit: (fn: (values: object) => unknown) => () =>
          fn({ email: "jana@example.com", password: "long-enough" }),
      }),
      ref: vue.ref,
      computed: vue.computed,
      nextTick: vue.nextTick,
    },
    render: true,
  });
  const root = mount(
    {
      render: () => vue.h(vue.Suspense, null, { default: () => vue.h(page) }),
    },
    () => ({}),
    (app) => {
      uiKit(app);
      app.config.warnHandler = () => {};
      app.component("AppLegalLinks", legal);
      for (const name of ["Field", "FieldLabel", "Input", "Button"]) {
        app.component(name, box("div"));
      }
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
  await settle();
  const all = (tag: string) => findAll(root, (node) => node.tag === tag);
  return {
    router,
    toast,
    external: () =>
      all("a")
        .map((link) => String(link.props.href))
        .filter((href) => href.startsWith("http")),
    async submit() {
      (all("form")[0]!.props.onSubmit as () => void)();
      await settle();
    },
  };
}

describe("/login", () => {
  it("links the configured legal pages, and none otherwise", async () => {
    const linked = await open({
      imprint: "https://example.com/imprint",
      privacy: "https://example.com/privacy",
    });
    expect(linked.external()).toEqual([
      "https://example.com/imprint",
      "https://example.com/privacy",
    ]);
    expect((await open()).external()).toEqual([]);
  });

  it("goes on to the page it was sent from, with its query", async () => {
    /* The weekly report's link, as the auth middleware passes it on. */
    for (const target of [
      "/project/proj_1/settings/project?section=weekly-report",
      "/en/project/proj_1/settings/project?section=weekly-report",
    ]) {
      const page = await open({ query: { redirect: target } });
      await page.submit();
      expect(page.router.push).toHaveBeenCalledWith(target);
      const signedIn = await open({
        query: { redirect: target },
        signedIn: true,
      });
      expect(signedIn.router.replace).toHaveBeenCalledWith(target);
    }
  });

  it("says wrong credentials in the reader's language", async () => {
    const page = await open({
      error: {
        code: "INVALID_EMAIL_OR_PASSWORD",
        status: 401,
        message: "Invalid email or password",
      },
    });
    await page.submit();
    expect(page.toast.error).toHaveBeenCalledWith(expect.any(String), {
      description: "E-Mail oder Passwort ist falsch.",
    });
  });
});
