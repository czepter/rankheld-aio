/* /register: closed without an invitation, and the token goes in the body. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";
import { z } from "zod";

import { germanT } from "../test/locale-t";
import { loadSfc, vue as sfcVue } from "../test/load-sfc";
import { findAll, mount, settle, textOf } from "../test/mount";
import { uiKit } from "../test/ui-kit";
import * as authError from "../utils/auth-error";
import * as authSchemas from "../utils/auth-schemas";
import { deriveName } from "../utils/derive-name";
import * as registration from "../../shared/utils/registration";

const TOKEN = "a".repeat(43);
const CLOSED =
  "Rankheld ist gerade im geschlossenen Test. Du brauchst eine Einladung.";
const INVALID = "Diese Einladung ist ungültig, abgelaufen oder schon benutzt.";

afterEach(() => vi.unstubAllGlobals());

const box = (tag: string) =>
  sfcVue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        sfcVue.h(tag, slots.default?.()),
  });

async function open({
  required = true,
  hash = "",
  error = null as null | { code: string; message?: string },
  imprint = "",
  privacy = "",
} = {}) {
  const signUp = { email: vi.fn(async () => ({ error })) };
  const toast = { success: vi.fn(), error: vi.fn() };
  const listeners: Record<string, () => void> = {};
  const window = {
    location: { hash },
    addEventListener: (name: string, fn: () => void) => {
      listeners[name] = fn;
    },
    removeEventListener: () => {},
  };
  const globals = {
    definePageMeta: () => {},
    useAuth: () => ({ signUp, isAuthenticated: vue.ref(false) }),
    useRouter: () => ({ replace: vi.fn() }),
    useLocalePath: () => (to: string) => to,
    useNuxtApp: () => ({ $toast: toast }),
    useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
    useRuntimeConfig: () => ({
      public: { legalImprintUrl: imprint, legalPrivacyUrl: privacy },
    }),
    useAsyncData: async (_key: string, handler: () => Promise<unknown>) => ({
      data: sfcVue.ref(await handler()),
    }),
    $fetch: async () => ({ inviteRequired: required }),
    toTypedSchema: (schema: unknown) => schema,
    useForm: () => ({
      handleSubmit: (fn: (values: object) => unknown) => () =>
        fn({ email: "jana@example.com", password: "long-enough" }),
    }),
    window,
    ref: sfcVue.ref,
    computed: sfcVue.computed,
    nextTick: sfcVue.nextTick,
    onMounted: sfcVue.onMounted,
    onBeforeUnmount: sfcVue.onBeforeUnmount,
  };
  const legal = await loadSfc("app/components/app/LegalLinks.vue", {
    globals,
    render: true,
  });
  const page = await loadSfc("app/pages/register.vue", {
    modules: {
      zod: { z },
      "~/utils/auth-error": authError,
      "~/utils/auth-schemas": authSchemas,
      "~/utils/derive-name": { deriveName },
      "~~/shared/utils/registration": registration,
    },
    globals,
    render: true,
  });
  const root = mount(
    {
      render: () =>
        sfcVue.h(sfcVue.Suspense, null, { default: () => sfcVue.h(page) }),
    },
    () => ({}),
    (app) => {
      uiKit(app);
      app.config.warnHandler = () => {};
      app.component("AppLegalLinks", legal);
      for (const name of ["Field", "FieldLabel", "FieldDescription"]) {
        app.component(name, box("div"));
      }
      app.component("Button", box("button"));
      app.component("Input", box("input"));
      app.component(
        "VeeField",
        sfcVue.defineComponent({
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
    signUp,
    toast,
    text: () => textOf(root),
    forms: () => all("form"),
    links: () => all("a"),
    async enter(next: string) {
      window.location.hash = next;
      listeners.hashchange!();
      await settle();
    },
    async submit() {
      (all("form")[0]!.props.onSubmit as () => void)();
      await settle();
    },
  };
}

describe("/register", () => {
  it("is closed without an invitation", async () => {
    const page = await open();
    expect(page.text()).toContain(CLOSED);
    expect(page.forms()).toEqual([]);
    expect(page.links().map((a) => a.props.href)).toEqual(["/login"]);
  });

  it("opens when an invitation arrives in the fragment", async () => {
    const page = await open();
    await page.enter(`#invite=${TOKEN}`);
    expect(page.forms()).toHaveLength(1);
    expect(page.text()).not.toContain(CLOSED);
  });

  it("sends the token from the fragment in the body", async () => {
    const page = await open({ hash: `#invite=${TOKEN}` });
    await page.submit();
    expect(page.signUp.email).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "jana@example.com",
        invitationToken: TOKEN,
      }),
    );
  });

  it("says a refused invitation inline, without a toast", async () => {
    const page = await open({
      hash: `#invite=${TOKEN}`,
      error: { code: "INVITATION_REQUIRED" },
    });
    await page.submit();
    expect(page.text()).toContain(INVALID);
    expect(page.toast.error).not.toHaveBeenCalled();
    expect(page.text()).not.toContain(TOKEN);
  });

  it("never shows the server's own text", async () => {
    const page = await open({
      hash: `#invite=${TOKEN}`,
      error: { code: "X", message: "Nope" },
    });
    await page.submit();
    expect(page.toast.error).toHaveBeenCalledWith(expect.any(String), {
      description: germanT("auth.errors.generic"),
    });
    expect(page.text()).not.toContain(INVALID);
  });

  it("shows the form on an open instance and sends no token", async () => {
    const page = await open({ required: false });
    await page.submit();
    expect(page.signUp.email).toHaveBeenCalledWith(
      expect.not.objectContaining({ invitationToken: expect.anything() }),
    );
  });

  it("links the legal pages that are configured", async () => {
    const both = await open({
      required: false,
      imprint: "https://example.com/imprint",
      privacy: "http://example.com/privacy",
    });
    expect(both.links().slice(-2)).toMatchObject([
      {
        props: {
          href: "https://example.com/imprint",
          target: "_blank",
          rel: "noopener",
        },
      },
      { props: { href: "http://example.com/privacy" } },
    ]);
    expect(both.text()).toContain("Impressum");
    expect(both.text()).toContain("Datenschutzerklärung");

    const none = await open({
      required: false,
      privacy: "javascript:alert(1)",
    });
    expect(none.links().map((a) => a.props.href)).toEqual(["/login"]);
  });

  it("links them while closed too", async () => {
    const page = await open({ imprint: "https://example.com/imprint" });
    expect(page.forms()).toEqual([]);
    expect(page.links().map((a) => a.props.href)).toEqual([
      "/login",
      "https://example.com/imprint",
    ]);
  });
});
