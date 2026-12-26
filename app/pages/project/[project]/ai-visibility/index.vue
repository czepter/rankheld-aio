<script setup lang="ts">
/*
 * KI-Sichtbarkeit (RANKH-110): whether AI searches name the brand and link
 * the site, per question, once a week. While AI visibility is not open to this project the
 * API answers 404 and so does this page.
 */
import { aiVisibilityApi } from "~/composables/useAiVisibility";
import {
  failedEngines,
  formatLongDay,
  hasEarlierResults,
  nextRunDay,
  engineList,
  focusFirst,
  orderEngines,
  resultRows,
  runProgress,
  skipReason,
  type FocusRef,
} from "~/utils/ai-visibility";
import { combineStates, sectionState } from "~/utils/section-state";
import type {
  AiVisibilityQuestionDto,
  AiVisibilityResultsDto,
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
const projectId = route.params.project as string;
const api = aiVisibilityApi(projectId);
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;

const { projects } = await useProjectData();
const project = projects.value.find((item) => item.id === projectId);
if (!project) {
  throw createError({
    statusCode: 404,
    message: t("overview.projectNotFound"),
  });
}

useHead({ title: () => t("aiVisibility.title") });

const settings = await useAsyncData(
  `ai-visibility-view:${projectId}`,
  () => $fetch<AiVisibilitySettingsViewDto>(`${api}/settings`, { headers }),
  { default: () => null },
);
/* Not open to this project: the page does not exist. */
if (
  (settings.error.value as { statusCode?: number } | null)?.statusCode === 404
) {
  throw createError({ statusCode: 404, message: "Not found" });
}
const questions = await useAsyncData(
  `ai-visibility-questions:${projectId}`,
  () => $fetch<AiVisibilityQuestionDto[]>(`${api}/questions`, { headers }),
  { default: () => null },
);
const results = await useAsyncData(
  `ai-visibility-results:${projectId}`,
  () => $fetch<AiVisibilityResultsDto>(`${api}/results`, { headers }),
  { default: () => null },
);

const state = computed(() =>
  combineStates(
    sectionState(settings.status.value, settings.data.value),
    sectionState(questions.status.value, questions.data.value),
    sectionState(results.status.value, results.data.value),
  ),
);
const refreshAll = () =>
  Promise.all([settings.refresh(), questions.refresh(), results.refresh()]);

const { can } = useProjectCapabilities(projectId);
const canSpend = computed(() => can("project.spend"));
const canWrite = computed(() => can("project.write"));

const view = computed(() => settings.data.value);
const enabled = computed(() => view.value?.settings.enabled === true);
const allQuestions = computed(() => questions.data.value ?? []);
const activeNow = computed(
  () => allQuestions.value.filter((item) => item.state === "active").length,
);
const maxActive = computed(() => view.value?.maxActiveQuestions ?? 0);
const engines = computed(() => orderEngines(view.value?.engines ?? []));
/* Switched on but not confirmed by this project: not asked (RANKH-129). */
const pending = computed(() =>
  enabled.value ? (view.value?.pendingEngines ?? []) : [],
);
const asked = computed(() =>
  engines.value.filter((engine) => !pending.value.includes(engine)),
);
const latestRun = computed(() => results.data.value?.latestRun ?? null);
const allResults = computed(() => results.data.value?.results ?? []);

const nextRun = computed(() => nextRunDay(new Date()));
const day = (value: string) => formatLongDay(value, locale.value);

/* Active questions first, each group in the order they were created. */
const rows = computed(() =>
  resultRows(
    [...allQuestions.value].sort(
      (a, b) =>
        Number(a.state === "paused") - Number(b.state === "paused") ||
        a.createdAt.localeCompare(b.createdAt),
    ),
    allResults.value,
    engines.value,
  ),
);

/* "Fortsetzen" and "KI-Suchen bestätigen" share one limit note, also with
   several paused questions (RANKH-133 14). */
const limitNoteShown = computed(
  () =>
    canSpend.value &&
    (allQuestions.value.some((item) => item.state === "paused") ||
      (pending.value.length > 0 && activeNow.value > 0)),
);

/* Nothing was ever set up: the start. */
const notSetUp = computed(
  () => !enabled.value && allQuestions.value.length === 0,
);
const setupOpen = ref(false);

const description = computed(() => {
  if (!enabled.value || notSetUp.value) return undefined;
  const run = latestRun.value;
  /* With every question paused there is no next run to name. */
  if (!activeNow.value) {
    return run
      ? t("aiVisibility.runs.last", { last: day(run.createdAt) })
      : undefined;
  }
  return run
    ? t("aiVisibility.runs.lastAndNext", {
        last: day(run.createdAt),
        next: day(nextRun.value),
      })
    : t("aiVisibility.runs.next", { next: day(nextRun.value) });
});

const progress = computed(() => runProgress(latestRun.value, allResults.value));
const skipped = computed(() =>
  latestRun.value?.state === "skipped" ? latestRun.value : null,
);
/* "Du siehst die letzten Ergebnisse davor" only when there are some. */
const skippedHasEarlier = computed(() =>
  hasEarlierResults(skipped.value, allResults.value),
);
const deadEngines = computed(() =>
  failedEngines(latestRun.value, allResults.value, asked.value),
);
const limitSkip = computed(() => {
  const reason = skipReason(skipped.value?.skipReason);
  return reason === "projectMonth" || reason === "accountMonth";
});

/* ── Actions ──────────────────────────────────────────────────────── */

const addOpen = ref(false);
const brandOpen = ref(false);
const editOpen = ref(false);
const deleteOpen = ref(false);
const target = ref<AiVisibilityQuestionDto | null>(null);

/*
 * Where the keyboard goes after an action (RANKH-133 3, 10): the question it
 * changed, after the table has its new rows; "Frage hinzufügen" once the
 * question is gone, after switching on and after confirming the cost.
 */
const table = ref<{ focusQuestion: (cuid: string) => boolean } | null>(null);
const addButton = ref<FocusRef>(null);
async function focusAdd() {
  await nextTick();
  focusFirst(addButton.value);
}
async function focusQuestion(cuid: string) {
  await nextTick();
  if (!table.value?.focusQuestion(cuid)) focusFirst(addButton.value);
}

async function onEnabled(next: AiVisibilitySettingsViewDto) {
  settings.data.value = next;
  setupOpen.value = false;
  await refreshAll();
  await focusAdd();
}

async function pause(question: AiVisibilityQuestionDto) {
  try {
    await $fetch(`${api}/questions/${encodeURIComponent(question.cuid)}`, {
      method: "PATCH",
      body: { state: "paused" },
    });
    $toast.success(t("aiVisibility.actions.paused"));
    await refreshAll();
  } catch {
    $toast.error(t("aiVisibility.actions.failed"));
  }
  await focusQuestion(question.cuid);
}

function edit(question: AiVisibilityQuestionDto) {
  target.value = question;
  editOpen.value = true;
}
function remove(question: AiVisibilityQuestionDto) {
  target.value = question;
  deleteOpen.value = true;
}
async function changed(message: string, cuid?: string) {
  $toast.success(message);
  await refreshAll();
  if (cuid) await focusQuestion(cuid);
  else await focusAdd();
}
</script>

<template>
  <div class="px-4 pt-6 pb-14 md:px-[34px] md:pt-[30px]">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <RhPageHeader
        :title="t('aiVisibility.title')"
        :description="description"
      />
      <div
        v-if="state === 'ready' && enabled && !setupOpen"
        class="flex flex-wrap gap-2"
      >
        <AppCapabilityGate
          capability="project.spend"
          :label="t('aiVisibility.actions.brand')"
        >
          <RhButton variant="secondary" @click="brandOpen = true">
            <Icon name="lucide:settings" class="size-4" aria-hidden="true" />
            {{ t("aiVisibility.actions.brand") }}
          </RhButton>
        </AppCapabilityGate>
        <AppCapabilityGate
          capability="project.spend"
          :label="t('aiVisibility.actions.add')"
        >
          <RhButton ref="addButton" data-add @click="addOpen = true">
            <Icon name="lucide:plus" class="size-4" aria-hidden="true" />
            {{ t("aiVisibility.actions.add") }}
          </RhButton>
        </AppCapabilityGate>
      </div>
    </div>

    <div
      v-if="state === 'loading'"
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
      <RhButton variant="secondary" @click="refreshAll()">
        {{ t("aiVisibility.retry") }}
      </RhButton>
    </AppChanceState>

    <template v-else-if="view">
      <!-- Set up, or switched on again after it was off -->
      <div v-if="setupOpen && canSpend" class="mt-6" data-state="setup">
        <AppAiVisibilitySetup
          :project-id="projectId"
          :view="view"
          :questions="allQuestions"
          :domain="project?.domain ?? null"
          @enabled="onEnabled"
          @stale="settings.data.value = $event"
        />
      </div>

      <div
        v-else-if="notSetUp"
        class="mt-6 max-w-[560px] py-6"
        data-state="empty"
      >
        <template v-if="canSpend">
          <h2 class="text-xl font-medium text-fg">
            {{ t("aiVisibility.empty.title") }}
          </h2>
          <p class="mt-2 mb-[18px] text-[15px] text-fg-2">
            {{
              t("aiVisibility.empty.text", {
                engines: engineList(
                  view?.engines ?? [],
                  (engine) => t(`aiVisibility.engines.${engine}`),
                  locale,
                ),
              })
            }}
          </p>
          <RhButton data-start @click="setupOpen = true">
            {{ t("aiVisibility.empty.start") }}
          </RhButton>
        </template>
        <template v-else>
          <h2 class="text-xl font-medium text-fg">
            {{ t("aiVisibility.empty.readOnlyTitle") }}
          </h2>
          <p class="mt-2 text-[15px] text-fg-2" data-read-only>
            {{ t("aiVisibility.empty.readOnlyText") }}
          </p>
        </template>
      </div>

      <template v-else>
        <div class="mt-6 space-y-3">
          <p v-if="!canWrite" class="text-[13.5px] text-fg-2" data-read-only>
            {{ t("aiVisibility.readOnly") }}
          </p>

          <div
            v-if="!enabled"
            role="status"
            class="flex gap-3 rounded-md bg-raised px-4 py-3.5 text-sm"
            data-note="off"
          >
            <Icon
              name="lucide:circle-pause"
              class="mt-0.5 size-4 shrink-0 text-fg-2"
              aria-hidden="true"
            />
            <div class="min-w-0 flex-1">
              <b class="block font-semibold text-fg">{{
                t("aiVisibility.notes.offTitle")
              }}</b>
              <span class="text-fg-2">{{
                t("aiVisibility.notes.offText")
              }}</span>
              <div v-if="canSpend" class="mt-3">
                <RhButton variant="secondary" @click="setupOpen = true">
                  {{ t("aiVisibility.notes.turnOn") }}
                </RhButton>
              </div>
            </div>
          </div>

          <AppAiVisibilityPendingEngines
            v-if="pending.length"
            :project-id="projectId"
            :view="view"
            :active-now="activeNow"
            :can-spend="canSpend"
            @updated="settings.data.value = $event"
            @confirmed="focusAdd()"
          />

          <AppAiVisibilityLimitNote
            v-if="limitNoteShown"
            :project-id="projectId"
          />

          <div
            v-if="progress"
            role="status"
            class="flex gap-3 rounded-md bg-raised px-4 py-3.5 text-sm"
            data-note="running"
          >
            <Icon
              name="lucide:loader-circle"
              class="mt-0.5 size-4 shrink-0 animate-spin text-fg-2"
              aria-hidden="true"
            />
            <div class="min-w-0 flex-1">
              <b class="block font-semibold text-fg">{{
                t("aiVisibility.notes.running", {
                  date: day(latestRun!.createdAt),
                  done: progress.done,
                  total: progress.total,
                })
              }}</b>
              <span class="text-fg-2">{{
                t("aiVisibility.notes.runningText")
              }}</span>
            </div>
          </div>

          <div
            v-if="skipped"
            role="status"
            class="flex gap-3 rounded-md bg-amber-bg px-4 py-3.5 text-sm"
            data-note="skipped"
          >
            <Icon
              name="lucide:triangle-alert"
              class="mt-0.5 size-4 shrink-0 text-amber"
              aria-hidden="true"
            />
            <div class="min-w-0 flex-1">
              <b class="block font-semibold text-fg">{{
                t("aiVisibility.notes.skippedTitle", {
                  date: day(skipped.createdAt),
                  reason: t(
                    `aiVisibility.notes.skipReason.${skipReason(skipped.skipReason)}`,
                  ),
                })
              }}</b>
              <span class="text-fg-2" data-skipped-text>{{
                t(
                  skippedHasEarlier
                    ? "aiVisibility.notes.skippedTextEarlier"
                    : "aiVisibility.notes.skippedText",
                )
              }}</span>
              <div v-if="limitSkip" class="mt-3">
                <AppAiVisibilityLimitHelp />
              </div>
            </div>
          </div>

          <div
            v-for="engine in deadEngines"
            :key="engine"
            role="status"
            class="flex gap-3 rounded-md bg-amber-bg px-4 py-3.5 text-sm"
            data-note="engine-failed"
          >
            <Icon
              name="lucide:triangle-alert"
              class="mt-0.5 size-4 shrink-0 text-amber"
              aria-hidden="true"
            />
            <div class="min-w-0 flex-1">
              <b class="block font-semibold text-fg">{{
                t("aiVisibility.notes.engineFailedTitle", {
                  engine: t(`aiVisibility.engines.${engine}`),
                  date: day(latestRun!.createdAt),
                })
              }}</b>
              <span class="text-fg-2">
                {{ t("aiVisibility.notes.engineFailedText") }}
                <template v-if="enabled && activeNow">{{
                  t("aiVisibility.notes.engineNextTry", { next: day(nextRun) })
                }}</template>
              </span>
            </div>
          </div>
        </div>

        <div class="mt-5">
          <AppAiVisibilityTable
            ref="table"
            :project-id="projectId"
            :rows="rows"
            :engines="engines"
            :pending="pending"
            :off="!enabled"
            :next-run="nextRun"
            :latest-period="latestRun?.periodStart ?? null"
            :active-now="activeNow"
            :max-active="maxActive"
            @edit="edit"
            @pause="pause"
            @remove="remove"
            @resumed="
              (question) =>
                changed(t('aiVisibility.actions.resumed'), question.cuid)
            "
          />
        </div>
      </template>

      <AppAiVisibilityAddDialog
        v-model:open="addOpen"
        :project-id="projectId"
        :active-now="activeNow"
        :max-active="maxActive"
        :next-run="nextRun"
        :engines="asked.length ? asked : engines"
        @added="
          (question) => changed(t('aiVisibility.actions.saved'), question.cuid)
        "
      />
      <AppAiVisibilityBrandDialog
        v-model:open="brandOpen"
        :project-id="projectId"
        :view="view"
        :domain="project?.domain ?? null"
        :next-run="nextRun"
        @saved="
          (next) => {
            settings.data.value = next;
            $toast.success(t('aiVisibility.actions.saved'));
          }
        "
      />
      <AppAiVisibilityEditDialog
        v-model:open="editOpen"
        :project-id="projectId"
        :question="target"
        :next-run="nextRun"
        hands-focus
        @saved="
          (question) =>
            changed(
              t('aiVisibility.actions.saved'),
              question?.cuid ?? target?.cuid,
            )
        "
      />
      <AppAiVisibilityDeleteDialog
        v-model:open="deleteOpen"
        :project-id="projectId"
        :question="target"
        hands-focus
        @deleted="changed(t('aiVisibility.actions.deleted'))"
        @pause="target && pause(target)"
      />
    </template>
  </div>
</template>
