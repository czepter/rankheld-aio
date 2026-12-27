<script setup lang="ts">
import { Sheet, SheetContent, SheetTitle } from "~/components/ui/sheet";
import { Switch } from "~/components/ui/switch";
import {
  addPattern,
  formFrom,
  isValidMaxPages,
  drawerLighthouse,
  lighthouseOption,
  requestBody,
  requestError,
  type AuditRequestError,
} from "~/utils/audit-model";
import { formatTimestampDay } from "~~/shared/utils/detail-format";
import {
  MAX_EXCLUDE_PATTERN_LENGTH,
  MAX_LIGHTHOUSE_PAGES,
  MAX_MAX_PAGES,
  MIN_MAX_PAGES,
} from "~~/shared/utils/audit-limits";
import type {
  AuditOptions,
  AuditRunDto,
  AuditScheduleDto,
  AuditScheduleFrequency,
} from "~~/shared/types/audit";

/* Starting a run, and the schedule that repeats it with the same options. */
const props = defineProps<{
  projectId: string;
  renderAvailable: boolean;
  defaultStartUrl: string;
  schedule: AuditScheduleDto | null;
  /** Options of the last run, to start from without a schedule. */
  lastOptions: AuditOptions | null;
  activeRunId: string | null;
}>();
const open = defineModel<boolean>("open", { required: true });
const emit = defineEmits<{
  started: [run: AuditRunDto];
  scheduleSaved: [schedule: AuditScheduleDto];
}>();

useReturnFocus(open);

type Repeat = "off" | AuditScheduleFrequency;
const REPEATS: Repeat[] = ["off", "weekly", "monthly"];

const form = ref(formFrom(null, false));
const lighthouse = ref(false);
const pattern = ref("");
const repeat = ref<Repeat>("off");
const notify = ref(true);
const notifyWorsening = ref(false);
const busy = ref<"start" | "schedule" | null>(null);
const startError = ref<AuditRequestError | null>(null);
const scheduleError = ref<AuditRequestError | null>(null);
const scheduleSaved = ref(false);

watch(
  open,
  (isOpen) => {
    if (!isOpen) return;
    form.value = formFrom(
      props.schedule?.options ?? props.lastOptions,
      props.renderAvailable,
    );
    lighthouse.value = drawerLighthouse(props.schedule, props.renderAvailable);
    repeat.value = props.schedule?.enabled ? props.schedule.frequency : "off";
    notify.value = props.schedule?.notifyOnNewCritical ?? true;
    notifyWorsening.value = props.schedule?.notifyOnWorsening ?? false;
    pattern.value = "";
    startError.value = null;
    scheduleError.value = null;
    scheduleSaved.value = false;
  },
  { immediate: true },
);

const pagesValid = computed(() => isValidMaxPages(form.value.maxPages));

function commitPattern() {
  const next = addPattern(form.value.excludePaths, pattern.value);
  if (next !== form.value.excludePaths) pattern.value = "";
  form.value.excludePaths = next;
}

const removePattern = (value: string) => {
  form.value.excludePaths = form.value.excludePaths.filter(
    (item) => item !== value,
  );
};

const body = () =>
  requestBody(
    form.value,
    lighthouseOption(lighthouse.value, props.renderAvailable),
  );

const base = () => `/api/projects/${encodeURIComponent(props.projectId)}/audit`;

async function start() {
  if (busy.value || !pagesValid.value) return;
  // A pattern typed but not yet added is meant too.
  commitPattern();
  busy.value = "start";
  startError.value = null;
  try {
    const run = await $fetch<AuditRunDto>(`${base()}/runs`, {
      method: "POST",
      body: body(),
    });
    open.value = false;
    emit("started", run);
  } catch (error) {
    startError.value = requestError(error);
  } finally {
    busy.value = null;
  }
}

async function saveSchedule() {
  if (busy.value || !pagesValid.value) return;
  commitPattern();
  busy.value = "schedule";
  scheduleError.value = null;
  scheduleSaved.value = false;
  try {
    const answer = await $fetch<{ schedule: AuditScheduleDto }>(
      `${base()}/schedule`,
      {
        method: "PUT",
        body: {
          enabled: repeat.value !== "off",
          frequency:
            repeat.value === "off"
              ? (props.schedule?.frequency ?? "weekly")
              : repeat.value,
          options: body(),
          notifyOnNewCritical: notify.value,
          notifyOnWorsening: notifyWorsening.value,
        },
      },
    );
    scheduleSaved.value = true;
    emit("scheduleSaved", answer.schedule);
  } catch (error) {
    scheduleError.value = requestError(error);
  } finally {
    busy.value = null;
  }
}

/* No outline classes: the fields take the focus ring the buttons have. */
const inputClass =
  "w-full min-w-0 rounded-md border border-line bg-card px-3 py-2 text-sm text-fg placeholder:text-fg-2";
</script>

<template>
  <Sheet v-model:open="open">
    <SheetContent
      side="right"
      :close-label="$t('detail.common.close')"
      :aria-describedby="undefined"
      class="w-full max-w-full gap-0 overflow-y-auto border-line bg-overlay px-5 py-[26px] text-fg sm:max-w-[520px] sm:px-7"
    >
      <SheetTitle class="pr-8 font-serif text-2xl font-normal text-fg">
        {{ $t("audit.start") }}
      </SheetTitle>
      <p class="mt-1.5 text-sm text-fg-2">{{ $t("audit.form.intro") }}</p>

      <form class="mt-5 grid gap-5" @submit.prevent="start">
        <label class="grid gap-1.5 text-sm">
          <span class="font-medium">{{ $t("audit.form.startUrl") }}</span>
          <input
            v-model="form.startUrl"
            type="text"
            inputmode="url"
            autocomplete="off"
            :placeholder="defaultStartUrl"
            :class="inputClass"
          />
          <span class="text-[13px] text-fg-2">
            {{ $t("audit.form.startUrlHint") }}
          </span>
        </label>

        <label class="grid gap-1.5 text-sm">
          <span class="font-medium">{{ $t("audit.form.maxPages") }}</span>
          <input
            v-model="form.maxPages"
            type="number"
            :min="MIN_MAX_PAGES"
            :max="MAX_MAX_PAGES"
            step="1"
            :aria-invalid="!pagesValid"
            :class="[inputClass, 'max-w-[160px]']"
          />
          <span
            class="text-[13px]"
            :class="pagesValid ? 'text-fg-2' : 'text-red'"
          >
            {{
              $t("audit.form.maxPagesHint", {
                min: MIN_MAX_PAGES,
                max: MAX_MAX_PAGES,
              })
            }}
          </span>
        </label>

        <div class="grid gap-1.5 text-sm">
          <div class="flex items-center gap-2.5">
            <Switch
              id="audit-render"
              v-model="form.renderJavascript"
              :disabled="!renderAvailable"
            />
            <label for="audit-render" class="font-medium">
              {{ $t("audit.form.render") }}
            </label>
          </div>
          <p class="text-[13px] text-fg-2">
            {{
              renderAvailable
                ? $t("audit.form.renderHint")
                : $t("audit.form.renderUnavailable")
            }}
          </p>
        </div>

        <div class="grid gap-1.5 text-sm">
          <div class="flex items-center gap-2.5">
            <Switch
              id="audit-lighthouse"
              v-model="lighthouse"
              :disabled="!renderAvailable"
            />
            <label for="audit-lighthouse" class="font-medium">
              {{ $t("audit.form.lighthouse") }}
            </label>
          </div>
          <p v-if="renderAvailable" class="text-[13px] text-fg-2">
            {{
              $t("audit.form.lighthouseHint", { count: MAX_LIGHTHOUSE_PAGES })
            }}
          </p>
        </div>

        <div class="grid gap-1.5 text-sm">
          <label for="audit-exclude" class="font-medium">
            {{ $t("audit.form.exclude") }}
          </label>
          <ul v-if="form.excludePaths.length" class="flex flex-wrap gap-1.5">
            <li v-for="item in form.excludePaths" :key="item">
              <button
                type="button"
                class="inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-full bg-raised px-2.5 font-mono text-[12.5px] break-all hover:bg-btn-hover focus-visible:outline-2 focus-visible:outline-ring"
                :aria-label="$t('audit.form.removePattern', { pattern: item })"
                @click="removePattern(item)"
              >
                {{ item }}
                <Icon name="lucide:x" class="size-3.5" aria-hidden="true" />
              </button>
            </li>
          </ul>
          <input
            id="audit-exclude"
            v-model="pattern"
            type="text"
            autocomplete="off"
            :maxlength="MAX_EXCLUDE_PATTERN_LENGTH"
            :placeholder="$t('audit.form.excludePlaceholder')"
            :class="inputClass"
            @keydown.enter.prevent="commitPattern"
          />
          <span class="text-[13px] text-fg-2">
            {{ $t("audit.form.excludeHint") }}
          </span>
        </div>

        <AppAuditRequestError
          v-if="startError"
          :project-id="projectId"
          :error="startError"
          :active-run-id="activeRunId"
        />

        <div class="flex flex-wrap gap-2">
          <RhButton type="submit" :disabled="busy !== null || !pagesValid">
            <Icon name="lucide:play" class="size-4" aria-hidden="true" />
            {{ $t("audit.start") }}
          </RhButton>
          <RhButton variant="secondary" @click="open = false">
            {{ $t("detail.common.cancel") }}
          </RhButton>
        </div>
      </form>

      <section class="mt-7 border-t border-line pt-5">
        <h3 id="audit-schedule" class="text-sm font-medium">
          {{ $t("audit.schedule.title") }}
        </h3>
        <div
          class="mt-2 inline-flex gap-0.5 rounded-md bg-raised p-0.5"
          role="group"
          aria-labelledby="audit-schedule"
        >
          <button
            v-for="option in REPEATS"
            :key="option"
            type="button"
            class="h-8 cursor-pointer rounded-[6px] px-3 text-sm"
            :class="
              repeat === option
                ? 'bg-seg-on text-fg shadow-seg'
                : 'text-fg-2 hover:text-fg'
            "
            :aria-pressed="repeat === option"
            @click="repeat = option"
          >
            {{ $t(`audit.schedule.${option}`) }}
          </button>
        </div>
        <p class="mt-2 text-[13px] text-fg-2">
          {{
            $t(
              lighthouse
                ? "audit.schedule.hintLighthouse"
                : "audit.schedule.hint",
            )
          }}
          <template v-if="schedule?.enabled">
            {{
              $t("audit.schedule.next", {
                date: formatTimestampDay(schedule.nextRunAt),
              })
            }}
          </template>
        </p>
        <div v-if="repeat !== 'off'" class="mt-3 flex items-center gap-2.5">
          <Switch id="audit-notify" v-model="notify" />
          <label for="audit-notify" class="text-sm font-medium">
            {{ $t("audit.schedule.notify") }}
          </label>
        </div>
        <div v-if="repeat !== 'off'" class="mt-3 flex items-center gap-2.5">
          <Switch id="audit-notify-worsening" v-model="notifyWorsening" />
          <label for="audit-notify-worsening" class="text-sm font-medium">
            {{ $t("audit.schedule.notifyWorsening") }}
          </label>
        </div>
        <AppAuditRequestError
          v-if="scheduleError"
          class="mt-3"
          :project-id="projectId"
          :error="scheduleError"
        />
        <div class="mt-3 flex flex-wrap items-center gap-3">
          <RhButton
            variant="secondary"
            :disabled="busy !== null || !pagesValid"
            @click="saveSchedule"
          >
            {{ $t("audit.schedule.save") }}
          </RhButton>
          <span class="text-sm text-fg-2" role="status">
            {{ scheduleSaved ? $t("audit.schedule.saved") : "" }}
          </span>
        </div>
      </section>
    </SheetContent>
  </Sheet>
</template>
