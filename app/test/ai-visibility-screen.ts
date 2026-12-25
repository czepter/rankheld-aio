/* Test-only: the AI visibility pages rendered to HTML with fixed data, the
   real result cells and table, and stand-ins for dialogs and menus. Nothing
   here reaches a provider: every request is answered by the fixtures. */
import * as aiVisibilityComposable from "../composables/useAiVisibility";
import type { LimitNotice } from "../composables/usePaidAction";
import { accountLimitText } from "../utils/account-limit";
import * as aiVisibility from "../utils/ai-visibility";
import * as money from "~~/shared/utils/money";
import * as sectionState from "../utils/section-state";
import * as sharedAiVisibility from "~~/shared/utils/ai-visibility";
import type {
  AiVisibilityQuestionDetailDto,
  AiVisibilityQuestionDto,
  AiVisibilityResultDto,
  AiVisibilityResultsDto,
  AiVisibilitySettingsViewDto,
} from "~~/shared/types/ai-visibility";
import type { ProjectRole } from "~~/shared/utils/project-capabilities";
import { roleHasCapability } from "~~/shared/utils/project-capabilities";

import { loadSfc, renderToString, vue } from "./load-sfc";
import { englishT, germanT } from "./locale-t";

export const ENGINES = ["chatgpt", "gemini", "google_ai_mode"];

const shown = (usd: number) => ({
  expectedUsd: usd,
  maxUsd: usd,
  units: 9,
  assumptions: [],
  pricesAsOf: "2026-12-24",
  amountsVisible: true,
});

export const settingsView = (
  over: Partial<AiVisibilitySettingsViewDto["settings"]> = {},
  activeQuestions = 3,
): AiVisibilitySettingsViewDto => ({
  settings: {
    enabled: true,
    locationCode: 2276,
    languageCode: "de",
    brandName: "Beispiel Studio",
    brandVariants: ["Beispielstudio"],
    costConfirmedAt: "2026-12-07T10:00:00.000Z",
    confirmedEngines: ENGINES,
    ...over,
  },
  engines: ENGINES,
  activeEngines: ENGINES,
  pendingEngines: [],
  activeQuestions,
  maxActiveQuestions: 10,
  estimate: shown(0.065),
  maxEstimate: shown(0.216),
  switchOnRunsNow: true,
});

export const question = (
  cuid: string,
  text: string,
  state: AiVisibilityQuestionDto["state"] = "active",
  versionId = cuid === "q1" ? 1 : 2,
): AiVisibilityQuestionDto => ({
  cuid,
  state,
  versionId,
  text,
  createdAt: `2026-12-0${cuid.length}T10:00:00.000Z`,
  updatedAt: "2026-12-07T10:00:00.000Z",
});

/** A run took place on the Monday of its week unless `runCreatedAt` says otherwise. */
export const result = (
  over: Partial<AiVisibilityResultDto> = {},
): AiVisibilityResultDto => {
  const periodStart = over.periodStart ?? "2026-12-21";
  return {
    questionCuid: "q1",
    questionState: "active",
    versionId: 1,
    questionText: "Welcher Fotograf in Jena macht natürliche Hochzeitsfotos?",
    engine: "chatgpt",
    periodStart,
    runCreatedAt: `${periodStart}T08:00:00.000Z`,
    state: "done",
    mentioned: true,
    linked: true,
    failureCode: null,
    date: "2026-12-21T09:00:00.000Z",
    ...over,
  };
};

const off = { mentioned: null, linked: null };

/** One question per state the table must tell apart. */
export const QUESTIONS = [
  question("q1", "Welcher Fotograf in Jena macht natürliche Hochzeitsfotos?"),
  question("q22", "Was kostet ein Hochzeitsfotograf in Thüringen?"),
];
export const RESULTS: AiVisibilityResultsDto = {
  latestRun: {
    periodStart: "2026-12-21",
    createdAt: "2026-12-21T08:00:00.000Z",
    state: "done",
    skipReason: null,
  },
  results: [
    result(),
    result({ engine: "gemini", mentioned: false, linked: false }),
    result({ engine: "google_ai_mode", state: "no_answer", ...off }),
    result({
      questionCuid: "q22",
      versionId: 2,
      mentioned: false,
      linked: false,
    }),
    result({
      questionCuid: "q22",
      versionId: 2,
      engine: "gemini",
      state: "failed",
      failureCode: "timeout",
      ...off,
    }),
  ],
};

export type ScreenOptions = {
  settings?: AiVisibilitySettingsViewDto | null;
  /** The status of the settings request; 404 is the switch being off. */
  settingsError?: number;
  questions?: AiVisibilityQuestionDto[];
  results?: AiVisibilityResultsDto;
  detail?: AiVisibilityQuestionDetailDto;
  /** Null: teams are off and everything is allowed. */
  role?: ProjectRole | null;
  failed?: boolean;
  /** Only these requests fail, by key, e.g. `ai-visibility-questions`. */
  failedRequests?: string[];
  locale?: "de" | "en";
  /** The question was deleted meanwhile: its request answers 404. */
  detailMissing?: boolean;
  route?: Record<string, string>;
  /** Replaces registered components, e.g. a real icon for a screenshot. */
  components?: Record<string, unknown>;
  /**
   * A limit blocks the project's paid buttons: "Fortsetzen", the limit note
   * and the closed paid bar are then the real components.
   */
  blocked?: LimitNotice;
  /** The signed-in user is a Rankheld admin. */
  admin?: boolean;
  /** The project's spend answer, as an admin's carries `adminLimit`. */
  spend?: Record<string, unknown>;
};

const passSlots = (tag: string) =>
  vue.defineComponent({
    setup:
      (_props, { slots }) =>
      () =>
        vue.h(tag, slots.default?.()),
  });

/** Renders one page to HTML; throws what the page throws (e.g. a 404). */
export async function renderScreen(path: string, options: ScreenOptions = {}) {
  const role = options.role === undefined ? null : options.role;
  const capabilities = () => ({
    role: vue.ref(role),
    can: (capability: string) =>
      role === null || roleHasCapability(role, capability as never),
  });
  const data: Record<string, unknown> = {
    "ai-visibility-view": options.settings ?? settingsView(),
    "ai-visibility-questions": options.questions ?? QUESTIONS,
    "ai-visibility-results": options.results ?? RESULTS,
    "ai-visibility-question": options.detail ?? null,
    "project-spend": options.spend ?? null,
  };
  const locale = options.locale ?? "de";
  const t = locale === "en" ? englishT : germanT;
  const globals = {
    ref: vue.ref,
    computed: vue.computed,
    watch: vue.watch,
    nextTick: vue.nextTick,
    definePageMeta: () => {},
    useHead: () => {},
    useRoute: () => ({
      params: { project: "p1", ...options.route },
    }),
    useI18n: () => ({ t, locale: vue.ref(locale) }),
    useNuxtApp: () => ({ $toast: { success: () => {}, error: () => {} } }),
    useRequestHeaders: () => ({}),
    useLocalePath: () => (to: string) => to,
    useProjectData: async () => ({
      projects: vue.ref([
        { id: "p1", name: "Beispiel", domain: "beispiel-studio.de" },
      ]),
    }),
    useProjectCapabilities: capabilities,
    useAuth: () => ({
      isAdmin: vue.ref(options.admin ?? false),
      user: vue.ref({ id: "me" }),
    }),
    useProjectSpend: () => ({
      data: vue.ref(data["project-spend"]),
    }),
    accountLimitText,
    createError: (input: { statusCode: number; message: string }) =>
      Object.assign(new Error(input.message), input),
    navigateTo: async () => {},
    useMoney: () => ({ usdMax: () => null }),
    resolveComponent: () => "a",
    $fetch: async () => {
      throw new Error("no request in a render test");
    },
    useAsyncData: async (key: string) => {
      const name = key.split(":")[0]!;
      const isSettings = name === "ai-visibility-view";
      const error =
        isSettings && options.settingsError
          ? { statusCode: options.settingsError }
          : name === "ai-visibility-question" && options.detailMissing
            ? { statusCode: 404 }
            : options.failed || options.failedRequests?.includes(name)
              ? { statusCode: 500 }
              : null;
      return {
        data: vue.ref(error ? null : data[name]),
        status: vue.ref(error ? "error" : "success"),
        error: vue.ref(error),
        refresh: async () => {},
      };
    },
  };
  const modules = {
    vue,
    "~/composables/useAiVisibility": aiVisibilityComposable,
    "~/composables/useProjectCapabilities": {
      useProjectCapabilities: capabilities,
    },
    "~/utils/ai-visibility": aiVisibility,
    "~/utils/section-state": sectionState,
    /* A render test never opens a paid bar; it may be blocked. */
    "~/composables/usePaidAction": {
      usePaidAction: () =>
        vue.reactive({ phase: "closed", blocked: options.blocked ?? null }),
      useStandingLimit: () => vue.computed(() => options.blocked ?? null),
    },
    "~~/shared/utils/money": money,
    "~~/shared/utils/ai-visibility": sharedAiVisibility,
  };
  const load = (file: string) =>
    loadSfc(file, { modules, globals, render: true });
  /* "Fortsetzen" with the same closed, maybe blocked bar as every other. */
  const resume = () =>
    loadSfc("app/components/app/AiVisibilityResume.vue", {
      modules: {
        ...modules,
        "~/composables/useAiVisibility": {
          ...aiVisibilityComposable,
          useOneMoreQuestion: () => ({
            paid: vue.reactive({
              phase: "closed",
              blocked: options.blocked ?? null,
            }),
            rows: undefined,
            fits: true,
            blockedText: null,
            confirmText: () => "",
          }),
        },
      },
      globals,
      render: true,
    });

  const page = await load(path);
  const app = vue.createSSRApp({
    render: () =>
      vue.h(vue.Suspense, null, { default: () => vue.h(page as never) }),
  });
  app.config.globalProperties.$t = t as never;
  app.config.warnHandler = () => {};
  const real = {
    AppAiVisibilityResult: "app/components/app/AiVisibilityResult.vue",
    AppAiVisibilityTable: "app/components/app/AiVisibilityTable.vue",
    AppAiVisibilityLimitHelp: "app/components/app/AiVisibilityLimitHelp.vue",
    AppAiVisibilityLimitNote: "app/components/app/AiVisibilityLimitNote.vue",
    AppAiVisibilityPendingEngines:
      "app/components/app/AiVisibilityPendingEngines.vue",
    AppCapabilityGate: "app/components/app/CapabilityGate.vue",
    AppChanceState: "app/components/app/ChanceState.vue",
    RhButton: "app/components/rh/RhButton.vue",
    RhChip: "app/components/rh/RhChip.vue",
    RhPageHeader: "app/components/rh/RhPageHeader.vue",
  };
  for (const [name, file] of Object.entries(real)) {
    app.component(name, await load(file));
  }
  app.component(
    "NuxtLink",
    vue.defineComponent({
      props: ["to"],
      setup:
        (props, { slots }) =>
        () =>
          vue.h("a", { href: props.to }, slots.default?.()),
    }),
  );
  app.component(
    "AppLockedAction",
    vue.defineComponent({
      props: { label: { type: String, default: "" } },
      setup: (props) => () =>
        vue.h("button", { "data-locked": "" }, props.label),
    }),
  );
  if (options.blocked) {
    app.component(
      "AppPaidActionConfirm",
      await load("app/components/app/PaidActionConfirm.vue"),
    );
  } else {
    app.component("AppPaidActionConfirm", { render: () => null });
  }
  app.component("AppAiVisibilitySetup", {
    render: () => vue.h("div", { "data-setup-form": "" }),
  });
  if (options.blocked) {
    app.component("AppAiVisibilityResume", await resume());
  } else {
    app.component("AppAiVisibilityResume", {
      render: () => vue.h("button", { "data-resume": "" }, "Fortsetzen"),
    });
  }
  for (const name of [
    "DropdownMenu",
    "DropdownMenuTrigger",
    "DropdownMenuContent",
    "DropdownMenuItem",
  ]) {
    app.component(name, passSlots("div"));
  }
  for (const name of [
    "AppAiVisibilityAddDialog",
    "AppAiVisibilityBrandDialog",
    "AppAiVisibilityEditDialog",
    "AppAiVisibilityDeleteDialog",
    "Icon",
  ]) {
    app.component(name, { render: () => null });
  }
  for (const [name, component] of Object.entries(options.components ?? {})) {
    app.component(name, component as never);
  }
  return renderToString(app);
}

export const INDEX = "app/pages/project/[project]/ai-visibility/index.vue";
export const DETAIL =
  "app/pages/project/[project]/ai-visibility/[question].vue";

/** The text a reader sees, tags dropped and entities kept. */
export const visibleText = (html: string) =>
  html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
