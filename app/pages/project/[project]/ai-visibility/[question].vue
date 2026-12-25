<script setup lang="ts">
/*
 * One question: per AI search the answer, its sources and every earlier run.
 * The answer text and the source titles come from outside. They are printed
 * as text only; a source is a link only with http or https.
 */
import { aiVisibilityApi } from "~/composables/useAiVisibility";
import {
  failureReason,
  formatLongDay,
  historyBlocks,
  isOwnDomain,
  markBrand,
  nextRunDay,
  orderEngines,
  resultKind,
  safeHref,
} from "~/utils/ai-visibility";
import { combineStates, sectionState } from "~/utils/section-state";
import type {
  AiVisibilityQuestionDetailDto,
  AiVisibilitySettingsViewDto,
} from "~~/shared/types/ai-visibility";

definePageMeta({
  middleware: "auth",
  layout: "app",
  title: "nav.groups.aiVisibility",
});

const route = useRoute();
const { t, locale } = useI18n();
const { $toast } = useNuxtApp();
const localePath = useLocalePath();
const projectId = route.params.project as string;
const questionCuid = route.params.question as string;
const api = aiVisibilityApi(projectId);
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;
const listPath = localePath(`/project/${projectId}/ai-visibility`);

const { projects } = await useProjectData();
const project = projects.value.find((item) => item.id === projectId);
if (!project) {
  throw createError({
    statusCode: 404,
    message: t("overview.projectNotFound"),
  });
}

const settings = await useAsyncData(
  `ai-visibility-view:${projectId}`,
  () => $fetch<AiVisibilitySettingsViewDto>(`${api}/settings`, { headers }),
  { default: () => null },
);
if (
  (settings.error.value as { statusCode?: number } | null)?.statusCode === 404
) {
  throw createError({ statusCode: 404, message: "Not found" });
}
const detail = await useAsyncData(
  `ai-visibility-question:${projectId}:${questionCuid}`,
  () =>
    $fetch<AiVisibilityQuestionDetailDto>(
      `${api}/questions/${encodeURIComponent(questionCuid)}`,
      { headers },
    ),
  { default: () => null },
);
const missing = computed(
  () =>
    (detail.error.value as { statusCode?: number } | null)?.statusCode === 404,
);
const state = computed(() =>
  combineStates(
    sectionState(settings.status.value, settings.data.value),
    sectionState(detail.status.value, detail.data.value),
  ),
);

const question = computed(() => detail.data.value);
useHead({ title: () => question.value?.text ?? t("aiVisibility.title") });

const engines = computed(() =>
  orderEngines(settings.data.value?.engines ?? []),
);
/*
 * A tab per switched-on AI search, plus one per switched-off search that
 * still has answers: those stay readable, but are no longer checked.
 */
const tabEngines = computed(() =>
  orderEngines([
    ...new Set([
      ...engines.value,
      ...(question.value?.results.map((result) => result.engine) ?? []),
    ]),
  ]),
);
const isOff = (name: string) => !engines.value.includes(name);
/* Switched on, but not yet confirmed by this project (RANKH-129). */
const isWaiting = (name: string) =>
  settings.data.value?.settings.enabled === true &&
  settings.data.value.pendingEngines.includes(name);
/* Paused or switched off: no run will come, so none is announced. */
const idleText = computed(() => {
  if (question.value?.state === "paused") {
    return t("aiVisibility.actions.paused");
  }
  return settings.data.value?.settings.enabled === true
    ? null
    : t("aiVisibility.runs.off");
});
const nextRun = computed(() => nextRunDay(new Date()));
const day = (value: string) => formatLongDay(value, locale.value);
const engineName = (engine: string) => t(`aiVisibility.engines.${engine}`);

/* The newest version is the one asked now. */
const currentVersion = computed(() => question.value?.versionId);

/* ── The AI search tabs ───────────────────────────────────────────── */

const selectedEngine = ref<string | null>(null);
const engine = computed(
  () => selectedEngine.value ?? tabEngines.value[0] ?? "chatgpt",
);
const latestOf = (name: string) =>
  question.value?.results
    .filter(
      (result) =>
        result.engine === name && result.versionId === currentVersion.value,
    )
    .sort((a, b) => b.periodStart.localeCompare(a.periodStart))[0] ?? null;

const tabs = ref<HTMLElement[]>([]);
function onTabKey(event: KeyboardEvent, index: number) {
  const step =
    event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
  if (!step && event.key !== "Home" && event.key !== "End") return;
  event.preventDefault();
  const count = tabEngines.value.length;
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? count - 1
        : (index + step + count) % count;
  selectRun(null);
  selectedEngine.value = tabEngines.value[next]!;
  tabs.value[next]?.focus();
}

/* ── The runs of the chosen AI search ─────────────────────────────── */

const blocks = computed(() =>
  question.value
    ? historyBlocks(question.value, engine.value, currentVersion.value)
    : [],
);
const chosenRun = ref<{ periodStart: string; versionId: number } | null>(null);
const selectRun = (run: { periodStart: string; versionId: number } | null) => {
  chosenRun.value = run;
};
const shown = computed(() => {
  const all = blocks.value.flatMap((block) => block.results);
  const pick = chosenRun.value;
  if (pick) {
    const found = all.find(
      (result) =>
        result.periodStart === pick.periodStart &&
        result.versionId === pick.versionId,
    );
    if (found) return found;
  }
  /* Until the current wording was asked, the tab says "noch nicht geprüft". */
  return (
    all.find((result) => result.versionId === currentVersion.value) ??
    /* A search that is not asked now: show its last answer. */
    (isOff(engine.value) || isWaiting(engine.value) ? (all[0] ?? null) : null)
  );
});
const shownKind = computed(() => resultKind(shown.value));

const brandNames = computed(() => {
  const own = settings.data.value?.settings;
  return [
    own?.brandName ?? "",
    ...(own?.brandVariants ?? []),
    project?.domain ?? "",
  ];
});
const answerParts = computed(() =>
  markBrand(shown.value?.answerText ?? "", brandNames.value),
);
const sources = computed(() =>
  (shown.value?.sources ?? []).map((source) => ({
    ...source,
    href: safeHref(source.url),
    own: isOwnDomain(source.domain, project?.domain),
  })),
);

/* ── Actions ──────────────────────────────────────────────────────── */

const editOpen = ref(false);
const deleteOpen = ref(false);
const activeNow = ref<number>(settings.data.value?.activeQuestions ?? 0);
const busy = ref(false);

async function reload() {
  await Promise.all([detail.refresh(), settings.refresh()]);
  activeNow.value = settings.data.value?.activeQuestions ?? 0;
}

async function pause() {
  if (!question.value || busy.value) return;
  busy.value = true;
  try {
    await $fetch(`${api}/questions/${encodeURIComponent(questionCuid)}`, {
      method: "PATCH",
      body: { state: "paused" },
    });
    $toast.success(t("aiVisibility.actions.paused"));
    await reload();
  } catch {
    $toast.error(t("aiVisibility.actions.failed"));
  } finally {
    busy.value = false;
  }
}

async function deleted() {
  $toast.success(t("aiVisibility.actions.deleted"));
  await navigateTo(listPath);
}

const storedAnswers = computed(
  () =>
    question.value?.results.filter((result) => result.state !== "pending")
      .length ?? null,
);
</script>

<template>
  <div class="px-4 pt-6 pb-14 md:px-[34px] md:pt-[30px]">
    <nav
      class="mb-2 flex items-center gap-1.5 text-[13px] text-fg-2 max-sm:hidden"
      :aria-label="t('aiVisibility.title')"
    >
      <NuxtLink :to="listPath" class="hover:text-fg">{{
        t("aiVisibility.title")
      }}</NuxtLink>
      <Icon name="lucide:chevron-right" class="size-3.5" aria-hidden="true" />
      <span>{{ t("aiVisibility.detail.crumb") }}</span>
    </nav>

    <AppChanceState
      v-if="missing"
      class="mt-6"
      :title="t('aiVisibility.detail.notFound')"
      data-state="missing"
    >
      <RhButton variant="secondary" :to="listPath">
        {{ t("aiVisibility.detail.back") }}
      </RhButton>
    </AppChanceState>

    <div
      v-else-if="state === 'loading'"
      class="mt-6 space-y-3 rounded-xl bg-card p-6 shadow-card"
      role="status"
      aria-busy="true"
      data-state="loading"
    >
      <span class="sr-only">{{ t("aiVisibility.loading") }}</span>
      <span
        v-for="width in ['100%', '80%', '60%']"
        :key="width"
        class="block h-3.5 animate-pulse rounded-md bg-raised"
        :style="{ width }"
        aria-hidden="true"
      />
    </div>

    <AppChanceState
      v-else-if="state === 'failed'"
      class="mt-6"
      :title="t('aiVisibility.failed')"
      :text="t('aiVisibility.failedText')"
      data-state="failed"
    >
      <RhButton variant="secondary" @click="reload()">
        {{ t("aiVisibility.retry") }}
      </RhButton>
    </AppChanceState>

    <template v-else-if="question">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="min-w-0">
          <h1
            class="font-serif text-[31px] leading-[1.15] font-normal tracking-[-0.015em] break-words text-fg max-sm:text-[26px]"
          >
            {{ question.text }}
          </h1>
          <RhChip v-if="question.state === 'paused'" class="mt-2">{{
            t("aiVisibility.table.paused")
          }}</RhChip>
        </div>
        <div class="flex flex-wrap items-start gap-2">
          <AppCapabilityGate
            capability="project.write"
            :label="t('aiVisibility.actions.edit')"
          >
            <RhButton variant="secondary" @click="editOpen = true">
              {{ t("aiVisibility.actions.edit") }}
            </RhButton>
          </AppCapabilityGate>
          <AppCapabilityGate
            v-if="question.state === 'active'"
            capability="project.write"
            :label="t('aiVisibility.actions.pause')"
          >
            <RhButton variant="secondary" :disabled="busy" @click="pause">
              {{ t("aiVisibility.actions.pause") }}
            </RhButton>
          </AppCapabilityGate>
          <AppAiVisibilityResume
            v-else
            :project-id="projectId"
            :question="question"
            :active-now="activeNow"
            :max-active="settings.data.value?.maxActiveQuestions ?? 0"
            @resumed="
              async () => {
                $toast.success(t('aiVisibility.actions.resumed'));
                await reload();
              }
            "
          />
          <AppCapabilityGate
            capability="project.write"
            :label="t('aiVisibility.actions.delete')"
          >
            <RhButton variant="secondary" @click="deleteOpen = true">
              {{ t("aiVisibility.actions.delete") }}
            </RhButton>
          </AppCapabilityGate>
        </div>
      </div>

      <AppCapabilityGate
        v-if="question.state === 'paused'"
        capability="project.spend"
      >
        <AppAiVisibilityLimitNote :project-id="projectId" class="mt-4" />
      </AppCapabilityGate>

      <div
        role="tablist"
        :aria-label="t('aiVisibility.detail.engineTabs')"
        class="mt-6 grid gap-2.5 max-sm:gap-1.5"
        :style="{
          gridTemplateColumns: `repeat(${tabEngines.length}, minmax(0, 1fr))`,
        }"
      >
        <button
          v-for="(name, index) in tabEngines"
          :id="`aiv-tab-${name}`"
          :key="name"
          ref="tabs"
          type="button"
          role="tab"
          :aria-selected="name === engine"
          :aria-controls="`aiv-panel-${name}`"
          :tabindex="name === engine ? 0 : -1"
          class="cursor-pointer rounded-md border bg-card px-4 py-3.5 text-left focus-visible:outline-2 focus-visible:outline-ring max-sm:px-2.5 max-sm:py-2.5"
          :class="
            name === engine
              ? 'border-blue-ink ring-1 ring-blue-ink'
              : 'border-line hover:border-fg-3'
          "
          @click="
            selectRun(null);
            selectedEngine = name;
          "
          @keydown="onTabKey($event, index)"
        >
          <b class="mb-2 block text-sm font-medium text-fg">{{
            engineName(name)
          }}</b>
          <span
            v-if="isOff(name)"
            class="block text-[13px] text-fg-2"
            data-engine-off
          >
            {{ t("aiVisibility.detail.engineOff") }}
          </span>
          <AppAiVisibilityResult
            v-else
            :result="latestOf(name)"
            :next-run="nextRun"
            :waiting="isWaiting(name)"
            :idle="idleText !== null"
            compact
          />
        </button>
      </div>

      <div
        class="mt-[22px] grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_320px]"
      >
        <div
          :id="`aiv-panel-${engine}`"
          role="tabpanel"
          :aria-labelledby="`aiv-tab-${engine}`"
          class="min-w-0 space-y-[22px]"
          :data-shown="shownKind"
        >
          <section class="rounded-xl bg-card p-5 shadow-card md:px-[22px]">
            <template v-if="!shown">
              <h2 class="mb-3 text-[17px] font-medium text-fg">
                {{ t("aiVisibility.detail.uncheckedTitle") }}
              </h2>
              <p class="text-sm text-fg-2">
                {{
                  isWaiting(engine)
                    ? t("aiVisibility.result.waiting")
                    : (idleText ??
                      t("aiVisibility.detail.uncheckedText", {
                        date: day(nextRun),
                      }))
                }}
              </p>
            </template>
            <template
              v-else-if="
                [
                  'mentionedLinked',
                  'mentioned',
                  'linked',
                  'notMentioned',
                ].includes(shownKind)
              "
            >
              <h2 class="mb-3 text-[17px] font-medium text-fg">
                {{
                  t("aiVisibility.detail.answerFrom", { date: day(shown.date) })
                }}
              </h2>
              <AppAiVisibilityResult
                class="mb-4"
                :result="shown"
                :next-run="nextRun"
              />
              <!-- Foreign text: printed as text, never as markup. -->
              <p
                v-if="shown.answerText"
                class="text-[15px] leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap text-fg"
                data-answer
              >
                <template v-for="(part, index) in answerParts" :key="index"
                  ><mark
                    v-if="part.mark"
                    class="rounded-[3px] bg-blue/20 px-[3px] py-px text-fg"
                    >{{ part.text }}</mark
                  ><template v-else>{{ part.text }}</template></template
                >
              </p>
              <p v-else class="text-sm text-fg-2">
                {{ t("aiVisibility.detail.emptyAnswer") }}
              </p>
            </template>
            <template v-else-if="shownKind === 'noAnswer'">
              <h2 class="mb-3 text-[17px] font-medium text-fg">
                {{
                  t("aiVisibility.detail.noAnswerFrom", {
                    date: day(shown.date),
                  })
                }}
              </h2>
              <AppAiVisibilityResult
                class="mb-4"
                :result="shown"
                :next-run="nextRun"
              />
              <p class="text-sm text-fg-2" data-no-answer>
                {{
                  t("aiVisibility.detail.noAnswerText", {
                    engine: engineName(engine),
                  })
                }}
              </p>
            </template>
            <template v-else-if="shownKind === 'failed'">
              <h2 class="mb-3 text-[17px] font-medium text-fg">
                {{
                  t("aiVisibility.detail.failedFrom", { date: day(shown.date) })
                }}
              </h2>
              <AppAiVisibilityResult
                class="mb-4"
                :result="shown"
                :next-run="nextRun"
              />
              <p class="text-sm text-fg-2" data-failed>
                {{
                  t(
                    `aiVisibility.detail.failedText.${failureReason(shown.failureCode)}`,
                    { engine: engineName(engine) },
                  )
                }}
              </p>
              <p
                v-if="!isWaiting(engine) && !isOff(engine) && !idleText"
                class="mt-2 text-sm text-fg-2"
              >
                {{ t("aiVisibility.detail.nextTry", { date: day(nextRun) }) }}
              </p>
            </template>
            <template v-else-if="shownKind === 'skipped'">
              <h2 class="mb-3 text-[17px] font-medium text-fg">
                {{
                  t("aiVisibility.detail.skippedFrom", {
                    date: day(shown.runCreatedAt),
                  })
                }}
              </h2>
              <p class="text-sm text-fg-2">
                {{ t("aiVisibility.detail.skippedText") }}
              </p>
              <div class="mt-3">
                <AppAiVisibilityLimitHelp />
              </div>
            </template>
            <template v-else>
              <h2 class="mb-3 text-[17px] font-medium text-fg">
                {{
                  t("aiVisibility.detail.pendingFrom", {
                    date: day(shown.date),
                  })
                }}
              </h2>
              <p class="text-sm text-fg-2">
                {{ t("aiVisibility.detail.pendingText") }}
              </p>
            </template>
          </section>

          <section
            v-if="
              shown &&
              [
                'mentionedLinked',
                'mentioned',
                'linked',
                'notMentioned',
              ].includes(shownKind)
            "
            class="rounded-xl bg-card p-5 shadow-card md:px-[22px]"
          >
            <h2 class="mb-1 text-[17px] font-medium text-fg">
              {{ t("aiVisibility.detail.sources") }}
            </h2>
            <ul v-if="sources.length" data-sources>
              <li
                v-for="(source, index) in sources"
                :key="index"
                class="flex justify-between gap-3 border-b border-line-soft py-[11px] text-sm last:border-b-0"
              >
                <div class="min-w-0">
                  <a
                    v-if="source.href"
                    :href="source.href"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="[overflow-wrap:anywhere] text-fg underline decoration-muted underline-offset-[3px] hover:decoration-fg"
                    >{{ source.title || source.domain || source.url }}</a
                  >
                  <span v-else class="[overflow-wrap:anywhere] text-fg">{{
                    source.title || source.domain || source.url
                  }}</span>
                  <span
                    v-if="source.title && source.domain"
                    class="block text-[13px] [overflow-wrap:anywhere] text-fg-2"
                    >{{ source.domain }}</span
                  >
                </div>
                <span
                  v-if="source.own"
                  class="shrink-0 font-medium whitespace-nowrap text-fg"
                  >{{ t("aiVisibility.detail.ownSite") }}</span
                >
              </li>
            </ul>
            <p v-else class="mt-2 text-sm text-fg-2">
              {{ t("aiVisibility.detail.noSources") }}
            </p>
          </section>
        </div>

        <section>
          <h2 class="mb-3 text-[17px] font-medium text-fg">
            {{ t("aiVisibility.detail.runs") }}
          </h2>
          <p v-if="!blocks.length" class="text-sm text-fg-2">
            {{ t("aiVisibility.detail.noRuns") }}
          </p>
          <div v-for="block in blocks" :key="block.versionId" data-version>
            <p
              v-if="block.oldText"
              class="px-2.5 pt-3.5 pb-1.5 text-[13px] break-words text-fg-2"
            >
              {{
                t("aiVisibility.detail.oldWording", {
                  date: day(block.until!),
                  text: block.oldText,
                })
              }}
            </p>
            <button
              v-for="run in block.results"
              :key="`${run.versionId}-${run.periodStart}`"
              type="button"
              class="flex min-h-11 w-full cursor-pointer justify-between gap-3 border-b border-line-soft px-2.5 py-[11px] text-left text-sm focus-visible:outline-2 focus-visible:outline-ring"
              :class="
                shown === run
                  ? 'rounded-md border-transparent bg-active text-fg'
                  : 'text-fg hover:bg-hover'
              "
              :aria-current="shown === run ? 'true' : undefined"
              @click="
                selectRun({
                  periodStart: run.periodStart,
                  versionId: run.versionId,
                })
              "
            >
              <span data-run-day>{{ day(run.runCreatedAt) }}</span>
              <span :class="shown === run ? '' : 'text-fg-2'">{{
                t(`aiVisibility.history.${resultKind(run)}`)
              }}</span>
            </button>
          </div>
        </section>
      </div>

      <AppAiVisibilityEditDialog
        v-model:open="editOpen"
        :project-id="projectId"
        :question="question"
        :next-run="nextRun"
        @saved="
          async () => {
            $toast.success(t('aiVisibility.actions.saved'));
            await reload();
          }
        "
      />
      <AppAiVisibilityDeleteDialog
        v-model:open="deleteOpen"
        :project-id="projectId"
        :question="question"
        :answers="storedAnswers"
        @deleted="deleted"
        @pause="pause"
      />
    </template>
  </div>
</template>
