/* Verify that vep_email and vep_sent cookies set `secure` over HTTPS while
   staying usable on local HTTP development (N-1). */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";
import { z } from "zod";

import { germanT } from "../test/locale-t";
import { loadSfc, vue as sfcVue } from "../test/load-sfc";
import { findAll, mount, settle } from "../test/mount";
import { uiKit } from "../test/ui-kit";
import * as secureCookie from "../composables/useSecureCookie";
import * as authError from "../utils/auth-error";
import * as authSchemas from "../utils/auth-schemas";

type RecordedCookieCall = {
  name: string;
  options: Record<string, unknown> | undefined;
};

afterEach(() => vi.unstubAllGlobals());

const box = (tag: string) =>
  sfcVue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        sfcVue.h(tag, slots.default?.()),
  });

async function mountVerifyEmailPending(protocol: "https:" | "http:") {
  const cookieCalls: RecordedCookieCall[] = [];
  vi.stubGlobal("useRequestHeaders", () => ({
    "x-forwarded-proto": protocol === "https:" ? "https" : "http",
  }));
  vi.stubGlobal("useRequestURL", () => ({ protocol }));
  vi.stubGlobal("useRuntimeConfig", () => ({
    public: {
      betterAuthUrl:
        protocol === "https:"
          ? "https://aio.rankheld.de"
          : "http://localhost:9999",
    },
  }));

  const globals: Record<string, unknown> = {
    definePageMeta: () => {},
    useAuth: () => ({
      user: sfcVue.ref({
        email: "unverified@example.com",
        emailVerified: false,
      }),
      client: { getSession: vi.fn(async () => ({ data: null })) },
      signOut: vi.fn(async () => {}),
    }),
    useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
    useLocalePath: () => (to: string) => to,
    useCookie: (name: string, options?: Record<string, unknown>) => {
      cookieCalls.push({ name, options });
      return sfcVue.ref(name === "vep_sent" ? "1" : null);
    },
    $fetch: vi.fn(async () => ({ ok: true })),
    ref: sfcVue.ref,
    computed: sfcVue.computed,
    onMounted: sfcVue.onMounted,
  };

  const page = await loadSfc("app/pages/verify-email-pending.vue", {
    modules: {
      "~/composables/useSecureCookie": secureCookie,
      "~/utils/auth-error": authError,
    },
    globals,
    render: true,
  });

  mount(
    page,
    () => ({}),
    (app) => {
      uiKit(app);
      app.config.warnHandler = () => {};
      app.component("Button", box("button"));
      app.component("Spinner", box("span"));
    },
  );
  await settle();
  return cookieCalls;
}

async function submitUnverifiedLogin(protocol: "https:" | "http:") {
  const cookieCalls: RecordedCookieCall[] = [];
  vi.stubGlobal("useRequestHeaders", () => ({
    "x-forwarded-proto": protocol === "https:" ? "https" : "http",
  }));
  vi.stubGlobal("useRequestURL", () => ({ protocol }));
  vi.stubGlobal("useRuntimeConfig", () => ({
    public: {
      betterAuthUrl:
        protocol === "https:"
          ? "https://aio.rankheld.de"
          : "http://localhost:9999",
    },
  }));

  const signIn = {
    email: vi.fn(async () => ({
      error: { code: "EMAIL_NOT_VERIFIED", status: 403 },
    })),
  };
  const router = { push: vi.fn(async () => {}), replace: vi.fn() };
  const globals: Record<string, unknown> = {
    definePageMeta: () => {},
    useAuth: () => ({ signIn, isAuthenticated: vue.ref(false) }),
    useRouter: () => router,
    useLocalePath: () => (to: string) => to,
    useRoute: () => ({ query: {} }),
    useNuxtApp: () => ({ $toast: { error: vi.fn(), success: vi.fn() } }),
    useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
    useCookie: (name: string, options?: Record<string, unknown>) => {
      cookieCalls.push({ name, options });
      return sfcVue.ref<string | null>(null);
    },
    toTypedSchema: (schema: unknown) => schema,
    useForm: () => ({
      handleSubmit: (fn: (values: object) => unknown) => () =>
        fn({
          email: "unverified@example.com",
          password: "long-enough-password",
          rememberMe: false,
        }),
    }),
    ref: sfcVue.ref,
    computed: sfcVue.computed,
    nextTick: sfcVue.nextTick,
  };

  const page = await loadSfc("app/pages/login.vue", {
    modules: {
      zod: { z },
      "~/components/ui/switch": { Switch: box("input") },
      "~/composables/useSecureCookie": secureCookie,
      "~/utils/auth-error": authError,
      "~/utils/auth-schemas": authSchemas,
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
      for (const name of [
        "Field",
        "FieldLabel",
        "FieldError",
        "AppLegalLinks",
      ]) {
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
              slots.default?.({
                field: {},
                errors: [],
                value: false,
                handleChange: () => {},
              }),
        }),
      );
    },
  );
  await settle();

  const form = findAll(root, (node) => node.tag === "form")[0];
  expect(form).toBeDefined();
  const onSubmit = form?.props?.onSubmit as (() => Promise<void>) | undefined;
  expect(typeof onSubmit).toBe("function");
  await onSubmit!();
  await settle();

  return cookieCalls;
}

describe("verify-email cookie secure flag (N-1)", () => {
  it("sets secure: true on vep_email and vep_sent over HTTPS", async () => {
    const pendingCalls = await mountVerifyEmailPending("https:");
    expect(pendingCalls.find((c) => c.name === "vep_email")?.options).toEqual(
      expect.objectContaining({
        sameSite: "lax",
        secure: true,
      }),
    );
    expect(pendingCalls.find((c) => c.name === "vep_sent")?.options).toEqual(
      expect.objectContaining({
        sameSite: "lax",
        secure: true,
      }),
    );

    const loginCalls = await submitUnverifiedLogin("https:");
    expect(loginCalls.find((c) => c.name === "vep_email")?.options).toEqual(
      expect.objectContaining({
        sameSite: "lax",
        secure: true,
      }),
    );
  });

  it("sets secure: false on vep_email and vep_sent on local HTTP", async () => {
    const pendingCalls = await mountVerifyEmailPending("http:");
    expect(pendingCalls.find((c) => c.name === "vep_email")?.options).toEqual(
      expect.objectContaining({
        sameSite: "lax",
        secure: false,
      }),
    );
    expect(pendingCalls.find((c) => c.name === "vep_sent")?.options).toEqual(
      expect.objectContaining({
        sameSite: "lax",
        secure: false,
      }),
    );

    const loginCalls = await submitUnverifiedLogin("http:");
    expect(loginCalls.find((c) => c.name === "vep_email")?.options).toEqual(
      expect.objectContaining({
        sameSite: "lax",
        secure: false,
      }),
    );
  });
});
