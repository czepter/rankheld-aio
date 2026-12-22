<script setup lang="ts">
import { prototypeSetupProgress } from "~/data/setup-progress";
import { isVisualPrototypeMode } from "~/utils/prototype-visual-mode";
import {
  setupStepPath,
  type SetupProgress,
  type SetupStep,
  type SetupStepState,
} from "~~/shared/utils/project-setup-checklist";

/**
 * Setup checklist card of the project dashboard. The state is derived on the
 * server on every request; this component only renders it, hides itself on
 * request and keeps itself current while the automatic steps are running.
 *
 * It never blocks the dashboard: a failed request renders nothing.
 */
const props = defineProps<{ projectId: string }>();
const emit = defineEmits<{ "add-annotation": [] }>();

const { t, te } = useI18n();
const route = useRoute();
const localePath = useLocalePath();

const prototype = isVisualPrototypeMode(route.query);
const apiPath = `/api/projects/${encodeURIComponent(props.projectId)}/setup-progress`;
const requestHeaders = import.meta.server
  ? useRequestHeaders(["cookie"])
  : undefined;

const { data: progress, refresh } = useAsyncData<SetupProgress | null>(
  `setup-progress:${props.projectId}`,
  async () => {
    if (prototype) return prototypeSetupProgress;
    try {
      return await $fetch<SetupProgress>(apiPath, {
        headers: requestHeaders,
      });
    } catch {
      return null;
    }
  },
  { default: () => null },
);

const dismissedLocally = ref(false);
const visible = computed(
  () => !dismissedLocally.value && progress.value?.visible === true,
);

const stepState = (key: SetupStep["key"]) =>
  progress.value?.steps.find((step) => step.key === key)?.state;

// Mounting the live component is what opens the event stream, so it only
// exists while a required step is connected and an automatic one is open.
const liveEnabled = computed(
  () =>
    !prototype &&
    visible.value &&
    stepState("gscConnected") === "done" &&
    (stepState("gscFirstData") !== "done" ||
      stepState("pagesDiscovered") !== "done"),
);

// Shortens a stored dismissal after a step it recorded as open was completed,
// so connecting and later disconnecting again is not swallowed.
let shortenedDismissal = false;
watch(
  progress,
  (value) => {
    if (!import.meta.client || prototype || shortenedDismissal) return;
    if (!value?.dismissalStale || value.visible) return;

    shortenedDismissal = true;
    $fetch<SetupProgress>(`${apiPath}/dismiss`, { method: "POST" })
      .then((next) => {
        progress.value = next;
      })
      .catch(() => {
        shortenedDismissal = false;
      });
  },
  { immediate: true },
);

async function dismiss() {
  dismissedLocally.value = true;
  if (prototype) return;
  try {
    await $fetch(`${apiPath}/dismiss`, { method: "POST" });
  } catch {
    // Hidden for this page view; it will simply show again next time.
  }
}

/* What a step's action changes; the other actions only lead to a page. */
const stepCapability = {
  gscConnected: "google.connect",
  gscFirstData: "project.read",
  serpKeyword: "project.read",
  pagesDiscovered: "project.read",
  firstAnnotation: "project.write",
} as const;

const stateIcon: Record<SetupStepState, string> = {
  done: "lucide:circle-check",
  running: "lucide:loader-circle",
  attention: "lucide:triangle-alert",
  todo: "lucide:circle",
};
const stateClass: Record<SetupStepState, string> = {
  done: "text-success",
  running: "text-warning",
  attention: "text-destructive",
  todo: "text-muted-foreground",
};

function hintText(step: SetupStep): string | null {
  const base = `setupChecklist.steps.${step.key}`;
  if (step.state === "done") {
    return step.detail === "noSitemap" ? t(`${base}.hintNoSitemap`) : null;
  }
  if (step.detail === "reauth") return t(`${base}.hintReauth`);
  if (step.detail === "syncError") return t(`${base}.hintSyncError`);
  if (step.state === "running") return t(`${base}.hintRunning`);
  return te(`${base}.hint`) ? t(`${base}.hint`) : null;
}

function actionText(step: SetupStep): string | null {
  const base = `setupChecklist.steps.${step.key}`;
  if (step.state === "done" && step.detail !== "noSitemap") return null;
  return t(
    step.detail === "reauth" ? `${base}.actionReauth` : `${base}.action`,
  );
}

defineExpose({ refresh });

const progressPercent = computed(() => {
  const total = progress.value?.totalCount ?? 0;
  return total === 0 ? 0 : ((progress.value?.doneCount ?? 0) / total) * 100;
});
</script>

<template>
  <section
    v-if="visible && progress"
    class="prototype-card overflow-hidden"
    aria-labelledby="setup-checklist-title"
  >
    <header class="flex items-center gap-3 border-b border-border px-4 py-3">
      <div class="min-w-0 flex-1">
        <h2 id="setup-checklist-title" class="text-sm font-semibold">
          {{ t("setupChecklist.title") }}
        </h2>
        <p class="mt-0.5 text-[12px] text-muted-foreground tabular-nums">
          {{
            t("setupChecklist.progress", {
              done: progress.doneCount,
              total: progress.totalCount,
            })
          }}
        </p>
      </div>
      <div
        class="hidden h-1.5 w-32 overflow-hidden rounded-full bg-secondary sm:block"
        aria-hidden="true"
      >
        <div
          class="h-full rounded-full bg-primary transition-[width]"
          :style="{ width: `${progressPercent}%` }"
        />
      </div>
      <button
        type="button"
        class="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        :aria-label="t('setupChecklist.dismiss')"
        :title="t('setupChecklist.dismiss')"
        @click="dismiss"
      >
        <Icon name="lucide:x" class="size-4" aria-hidden="true" />
      </button>
    </header>

    <ol class="divide-y divide-border">
      <li
        v-for="step in progress.steps"
        :key="step.key"
        class="flex items-start gap-3 px-4 py-2.5"
      >
        <Icon
          :name="stateIcon[step.state]"
          class="mt-0.5 size-4 shrink-0"
          :class="[
            stateClass[step.state],
            step.state === 'running' ? 'animate-spin' : '',
          ]"
          aria-hidden="true"
        />
        <div class="min-w-0 flex-1">
          <p class="flex flex-wrap items-center gap-x-2 text-[13px]">
            <span
              class="font-medium"
              :class="step.state === 'done' ? 'text-muted-foreground' : ''"
            >
              {{ t(`setupChecklist.steps.${step.key}.title`) }}
            </span>
            <span
              class="text-[11px] font-medium"
              :class="stateClass[step.state]"
            >
              {{ t(`setupChecklist.state.${step.state}`) }}
            </span>
            <span
              v-if="!step.required"
              class="text-[11px] text-muted-foreground"
            >
              · {{ t("setupChecklist.optional") }}
            </span>
          </p>
          <p
            v-if="hintText(step)"
            class="mt-0.5 text-[12px] text-muted-foreground"
          >
            {{ hintText(step) }}
          </p>
        </div>

        <AppCapabilityGate
          v-if="actionText(step)"
          :capability="stepCapability[step.key]"
        >
          <button
            v-if="step.key === 'firstAnnotation'"
            type="button"
            class="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-primary transition-colors hover:text-primary/80"
            @click="emit('add-annotation')"
          >
            {{ actionText(step) }}
          </button>
          <NuxtLink
            v-else-if="setupStepPath(projectId, step.key)"
            :to="localePath(setupStepPath(projectId, step.key) as string)"
            class="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-primary transition-colors hover:text-primary/80"
          >
            {{ actionText(step) }}
            <Icon
              name="lucide:arrow-up-right"
              class="size-3"
              aria-hidden="true"
            />
          </NuxtLink>
        </AppCapabilityGate>
      </li>
    </ol>

    <AppProjectSetupChecklistLive
      v-if="liveEnabled"
      :project-id="projectId"
      @refresh="refresh()"
    />
  </section>
</template>
