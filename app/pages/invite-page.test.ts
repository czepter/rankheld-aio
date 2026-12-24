/* /invite/[token] in every state, and that with teams off it does not exist. */
import { afterEach, describe, expect, it, vi } from "vitest";
import * as vue from "vue";

import { PROJECTS_DATA_KEY } from "../composables/useProjectData";
import { germanT } from "../test/locale-t";
import { loadSfc, vue as sfcVue } from "../test/load-sfc";
import {
  click,
  findAll,
  mount,
  textOf,
  typeInto,
  vModelText,
} from "../test/mount";
import { apiError } from "../utils/analytics-ui";
import * as authError from "../utils/auth-error";
import * as registration from "../../shared/utils/registration";
import { maskInvitedEmail } from "../../shared/utils/mask-invited-email";

afterEach(() => vi.unstubAllGlobals());

const settle = async () => {
  for (let i = 0; i < 8; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

const PENDING = {
  status: "pending",
  projectName: "Shop",
  role: "viewer",
  email: "jana@example.com",
  accountExists: true,
};

const refusal = (statusCode: number, data?: Record<string, unknown>) =>
  Object.assign(new Error("refused"), { statusCode, data: { data } });

const passThrough = (tag: string) =>
  sfcVue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        sfcVue.h(tag, slots.default?.()),
  });

const STUBS = {
  AppBrandMark: passThrough("p"),
  Button: sfcVue.defineComponent({
    props: { asChild: Boolean },
    setup:
      (props, { slots }) =>
      () =>
        props.asChild
          ? slots.default?.()
          : sfcVue.h("button", slots.default?.()),
  }),
  NuxtLink: passThrough("a"),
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
};

type Options = {
  preview?: () => unknown;
  /** The signed-in address; null is nobody. */
  session?: string | null;
  accept?: () => unknown;
  signInEmail?: () => Promise<{ error: null | { code: string } }>;
  /** What the person's teams are once the invitation is accepted. */
  teams?: { cuid: string; propertyCount: number }[];
  /** Whether a new account needs an account invitation. */
  inviteRequired?: boolean;
  signUpError?: { code: string };
  /** Whether signing up leaves a session behind. */
  signedUpWithSession?: boolean;
};

async function mountInvite({
  preview = () => PENDING,
  session = null,
  accept = () => ({
    project: { cuid: "p", name: "Shop" },
    role: "viewer",
    alreadyMember: false,
  }),
  signInEmail,
  signedUpWithSession = false,
  teams = [],
  inviteRequired = false,
  signUpError,
}: Options = {}) {
  let current = session;
  const $fetch = vi.fn(async (url: string, _options?: unknown) => {
    if (url === "/api/invitations/accept") return accept();
    if (url === "/api/resend-verification") return { sent: true };
    if (url === "/api/teams") return { teams };
    if (url === "/api/registration") return { inviteRequired };
    return preview();
  });
  const signIn = {
    email: vi.fn(async (input: { email: string }) => {
      const result = signInEmail ? await signInEmail() : { error: null };
      if (!result.error) current = input.email;
      return result;
    }),
  };
  const signUp = {
    email: vi.fn(async (input: { email: string }) => {
      if (signUpError) return { error: signUpError };
      if (signedUpWithSession) current = input.email;
      return { error: null };
    }),
  };
  const signOut = vi.fn(async () => {
    current = null;
  });
  const toast = { success: vi.fn(), error: vi.fn() };
  const navigateTo = vi.fn(async () => {});
  const clearNuxtData = vi.fn();
  const choose = vi.fn();

  async function useAsyncData(_key: string, handler: () => Promise<unknown>) {
    const data = vue.ref<unknown>(undefined);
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
    await refresh();
    return { data, error, refresh };
  }

  const globals = {
    definePageMeta: () => {},
    useRoute: () => ({ params: { token: "tok" }, query: {} }),
    useLocalePath: () => (to: string) => to,
    useI18n: () => ({ t: germanT, locale: vue.ref("de") }),
    useNuxtApp: () => ({ $toast: toast }),
    useAuth: () => ({
      client: {
        getSession: async () => ({
          data: current ? { user: { id: "u1", email: current } } : null,
        }),
      },
      signIn,
      signUp,
      signOut,
    }),
    useId: () => "id",
    useTeamChoice: () => ({ choose }),
    useAsyncData,
    createError: (input: Record<string, unknown>) =>
      Object.assign(new Error(String(input.statusMessage)), input),
    navigateTo,
    clearNuxtData,
    ref: sfcVue.ref,
    computed: sfcVue.computed,
    watch: sfcVue.watch,
    nextTick: sfcVue.nextTick,
    onMounted: sfcVue.onMounted,
    $fetch,
  };

  const page = await loadSfc("app/pages/invite/[token].vue", {
    modules: {
      "~/composables/useProjectData": { PROJECTS_DATA_KEY },
      "~/composables/useTeams": { TEAMS_DATA_KEY: "teams" },
      "~/utils/analytics-ui": { apiError },
      "~/utils/auth-error": authError,
      "~~/shared/utils/mask-invited-email": { maskInvitedEmail },
      "~~/shared/utils/registration": registration,
      vue: { ...sfcVue, vModelText },
    },
    globals,
    render: true,
  });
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
      for (const [name, stub] of Object.entries(STUBS)) {
        app.component(name, stub as never);
      }
    },
  );
  await settle();

  const all = (tag: string) => findAll(root, (node) => node.tag === tag);
  return {
    thrown,
    choose,
    signIn,
    signUp,
    signOut,
    toast,
    navigateTo,
    clearNuxtData,
    $fetch,
    accepted: () =>
      $fetch.mock.calls.filter(([url]) => url === "/api/invitations/accept"),
    text: () => textOf(root),
    inputs: () => all("input"),
    async press(label: string) {
      click(root, label);
      await settle();
    },
    async submit() {
      const [form] = all("form");
      (form!.props.onSubmit as (event: object) => void)({
        preventDefault() {},
      });
      await settle();
    },
    async type(index: number, value: string) {
      typeInto(all("input")[index]!, value);
      await settle();
    },
  };
}

const INVALID = "Einladung ungültig oder abgelaufen";

describe("/invite/[token]", () => {
  describe("a team invitation", () => {
    const team = (over: Options = {}) =>
      mountInvite({
        session: "jana@example.com",
        preview: () => ({
          kind: "team",
          status: "pending",
          teamName: "Studio",
          role: "editor",
          email: "jana@example.com",
          accountExists: true,
        }),
        accept: () => ({
          kind: "team",
          team: { cuid: "t", name: "Studio" },
          role: "editor",
          alreadyMember: false,
        }),
        teams: [{ cuid: "t", propertyCount: 2 }],
        ...over,
      });

    it("has its own words", async () => {
      const page = await team();
      expect(page.text()).toContain("Team Studio beitreten");
      expect(page.text()).toContain("Arbeitet an den Properties des Teams");
      expect(page.text()).not.toContain("Bei Studio mitarbeiten");
    });

    it("chooses the team and shows its properties", async () => {
      const page = await team();
      await page.press("Einladung annehmen");
      expect(page.thrown).toEqual([]);
      expect(page.choose).toHaveBeenCalledWith("u1", "t");
      expect(page.navigateTo).toHaveBeenCalledWith("/dashboard");
      expect(page.toast.success).toHaveBeenCalledWith(
        "Willkommen im Team Studio",
        expect.anything(),
      );
    });

    it("opens the team page while the team has no property", async () => {
      const page = await team({ teams: [{ cuid: "t", propertyCount: 0 }] });
      await page.press("Einladung annehmen");
      expect(page.navigateTo).toHaveBeenCalledWith("/team/t");
    });

    it("leads a member to the team", async () => {
      const page = await team({
        accept: () => ({
          kind: "team",
          team: { cuid: "t", name: "Studio" },
          role: "editor",
          alreadyMember: true,
        }),
      });
      await page.press("Einladung annehmen");
      expect(page.text()).toContain("Du bist schon Mitglied");
      expect(page.text()).toContain("Zum Team");
      expect(page.choose).not.toHaveBeenCalled();
    });

    it("says where to look when the link was used", async () => {
      const page = await mountInvite({
        session: "jana@example.com",
        preview: () => ({ kind: "team", status: "used" }),
      });
      expect(page.text()).toContain("findest du das Team in der Seitenleiste");
    });
  });

  it("does not exist while teams are off", async () => {
    const page = await mountInvite({
      preview: () => {
        throw refusal(404);
      },
    });
    expect(page.thrown.map((error) => error.statusCode)).toContain(404);
    /* A fatal error would put the URL, token included, on the console. */
    expect(page.thrown).not.toContainEqual(
      expect.objectContaining({ fatal: true }),
    );
    expect(page.text()).toBe("");
  });

  it.each([
    [
      "an unknown token",
      () => {
        throw refusal(404, { code: "invitation_not_found" });
      },
    ],
    ["a used one", () => ({ status: "used" })],
    ["a withdrawn one", () => ({ status: "revoked" })],
    ["an expired one", () => ({ status: "expired" })],
  ])("answers %s with the one shared message", async (_name, preview) => {
    const out = await mountInvite({ preview });
    expect(out.text()).toContain(INVALID);
    expect(out.text()).toContain("Anmelden");

    const signedIn = await mountInvite({ preview, session: "a@b.de" });
    expect(signedIn.text()).toContain(INVALID);
    expect(signedIn.text()).toContain("Zu meinen Properties");
  });

  it("offers a retry when the invitation could not be checked", async () => {
    let broken = true;
    const page = await mountInvite({
      preview: () => {
        if (broken) throw refusal(500);
        return PENDING;
      },
    });
    expect(page.text()).toContain("Die Einladung konnte nicht geprüft werden.");
    broken = false;
    await page.press("Erneut versuchen");
    expect(page.text()).toContain("Bei Shop mitarbeiten");
  });

  it("signs an existing account in with the invited address and accepts", async () => {
    const page = await mountInvite();
    expect(page.text()).toContain("Bei Shop mitarbeiten");
    expect(page.inputs()[0]!.props.value).toBeDefined();
    await page.type(1, "secret-password");
    await page.submit();
    expect(page.signIn.email).toHaveBeenCalledWith({
      email: "jana@example.com",
      password: "secret-password",
    });
    expect(page.accepted()).toHaveLength(1);
    expect(page.clearNuxtData).toHaveBeenCalledWith(PROJECTS_DATA_KEY);
    expect(page.navigateTo).toHaveBeenCalledWith("/project/p");
    expect(page.toast.success).toHaveBeenCalledWith(
      "Willkommen bei Shop",
      expect.objectContaining({
        description: expect.stringContaining("Du bist Leser"),
      }),
    );
  });

  it("ties a form message to its field", async () => {
    const page = await mountInvite({
      preview: () => ({ ...PENDING, accountExists: false }),
    });
    await page.submit();
    const [, name, password] = page.inputs();
    expect(name!.props["aria-invalid"]).toBe("true");
    expect(name!.props["aria-describedby"]).toBe("id-error");
    expect(password!.props["aria-invalid"]).toBeUndefined();

    await page.type(1, "Jana");
    await page.submit();
    expect(page.inputs()[1]!.props["aria-invalid"]).toBeUndefined();
    expect(page.inputs()[2]!.props["aria-describedby"]).toBe(
      "id-password-hint id-error",
    );
  });

  it("says to open the invitation again after a password reset", async () => {
    const page = await mountInvite();
    expect(page.text()).toContain(
      "Öffne nach dem Zurücksetzen den Link aus der Einladung noch einmal.",
    );
  });

  it("says a wrong password without accepting", async () => {
    const page = await mountInvite({
      signInEmail: async () => ({ error: { code: "INVALID_PASSWORD" } }),
    });
    await page.type(1, "wrong-password");
    await page.submit();
    expect(page.text()).toContain("Anmelden hat nicht geklappt.");
    expect(page.accepted()).toEqual([]);
  });

  it("creates an account and waits for the address to be confirmed", async () => {
    const page = await mountInvite({
      preview: () => ({ ...PENDING, accountExists: false }),
    });
    await page.submit();
    expect(page.text()).toContain("Bitte gib deinen Namen ein.");
    await page.type(1, "Jana");
    await page.type(2, "short");
    await page.submit();
    expect(page.text()).toContain("mindestens 8 Zeichen");
    expect(page.signUp.email).not.toHaveBeenCalled();

    await page.type(2, "long-enough");
    await page.submit();
    expect(page.signUp.email).toHaveBeenCalledWith(
      expect.objectContaining({
        email: "jana@example.com",
        callbackURL: "/invite/tok",
      }),
    );
    expect(page.text()).toContain("Bestätige deine Adresse");
    expect(page.accepted()).toEqual([]);
  });

  describe("while accounts need an invitation of their own", () => {
    const CLOSED = "Rankheld ist gerade im geschlossenen Test.";
    const fresh = () => ({ ...PENDING, accountExists: false });

    it("offers no sign-up form, only the way to sign in", async () => {
      const page = await mountInvite({
        preview: fresh,
        inviteRequired: true,
      });
      expect(page.text()).toContain(CLOSED);
      expect(page.text()).toContain("mit jana@example.com an");
      expect(page.inputs()).toEqual([]);

      await page.press("Ich habe schon ein Konto");
      expect(page.text()).toContain("Anmelden und annehmen");
      expect(page.text()).not.toContain(CLOSED);
    });

    it("leaves an existing account to sign in", async () => {
      const page = await mountInvite({ inviteRequired: true });
      expect(page.text()).toContain("Anmelden und annehmen");
      expect(page.text()).not.toContain(CLOSED);
    });

    it("says the same when the server refuses the sign-up", async () => {
      const page = await mountInvite({
        preview: fresh,
        signUpError: { code: "INVITATION_REQUIRED" },
      });
      await page.type(1, "Jana");
      await page.type(2, "long-enough");
      await page.submit();
      expect(page.text()).toContain(CLOSED);
      expect(page.accepted()).toEqual([]);
    });
  });

  it("accepts at once when the new account is signed in", async () => {
    const page = await mountInvite({
      preview: () => ({ ...PENDING, accountExists: false }),
      signedUpWithSession: true,
    });
    await page.type(1, "Jana");
    await page.type(2, "long-enough");
    await page.submit();
    expect(page.accepted()).toHaveLength(1);
    expect(page.navigateTo).toHaveBeenCalledWith("/project/p");
  });

  it("accepts for the signed-in invited address only on the button", async () => {
    const page = await mountInvite({ session: "Jana@Example.com" });
    expect(page.accepted()).toEqual([]);
    await page.press("Einladung annehmen");
    expect(page.accepted()).toEqual([
      ["/api/invitations/accept", { method: "POST", body: { token: "tok" } }],
    ]);
    expect(page.navigateTo).toHaveBeenCalledWith("/project/p");
  });

  it("names another account the invited address only masked", async () => {
    const page = await mountInvite({ session: "tom@example.com" });
    expect(page.text()).toContain(
      "Du bist als tom@example.com angemeldet. Die Einladung ging an j***@example.com.",
    );
    expect(page.text()).not.toContain("jana@example.com");
    await page.press("Abmelden und neu anmelden");
    expect(page.signOut).toHaveBeenCalled();
    expect(page.text()).toContain("Anmelden und annehmen");
  });

  it.each([
    [
      "already a member",
      () => ({
        project: { cuid: "p", name: "Shop" },
        role: "viewer",
        alreadyMember: true,
      }),
      "Du bist schon Mitglied",
    ],
    [
      "the owner",
      () => {
        throw refusal(409, { code: "already_member" });
      },
      "Du bist schon Mitglied",
    ],
    [
      "too late",
      () => {
        throw refusal(410, { code: "invitation_expired" });
      },
      INVALID,
    ],
    [
      "a failure",
      () => {
        throw refusal(500);
      },
      "Die Einladung wurde nicht angenommen.",
    ],
  ])("answers an accept that is %s", async (_name, accept, text) => {
    const page = await mountInvite({ session: "jana@example.com", accept });
    await page.press("Einladung annehmen");
    expect(page.text()).toContain(text);
    expect(page.navigateTo).not.toHaveBeenCalled();
  });
});
