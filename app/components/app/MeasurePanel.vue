<script setup lang="ts">
import {
  formatIsoDay,
  formatTimestampDay,
  timestampIsoDay,
} from "~~/shared/utils/detail-format";
import {
  effectLines,
  evidenceColumns,
  historyEntries,
} from "~/utils/measure-detail";
import {
  COLUMN_BAR_CLASS,
  COLUMN_COLOR,
} from "~~/shared/utils/page-comparison-columns";
import { gapTitleKey } from "~~/shared/utils/page-comparison-gaps";
import { measurePageLabel } from "~/utils/measures";
import { DELTA_TONE_CLASS } from "~~/shared/utils/rh-delta";
import { formatShortDay } from "~/utils/rh-chart";
import {
  MEASURE_MIN_DONE_ON,
  MEASURE_PRIORITIES,
  type EditableMeasureStatus,
  type MeasureDto,
  type MeasurePriority,
} from "~~/shared/types/measures";

/* One measure: status, priority, effect, what it concerns, where it came
   from. Every change is sent up and shown only once it is stored, so a failed
   save leaves the old value in place. The controls stay usable while a save
   runs: the page sends the changes of one measure one after the other, and a
   disabled control would drop the keyboard focus. */
const props = defineProps<{
  measure: MeasureDto;
  projectId: string;
  domain: string;
  /** Today, YYYY-MM-DD: the latest day a measure can be done on. */
  today: string;
  saving: boolean;
  /** Counts the failed saves; the date field starts over when it grows. */
  failures: number;
}>();

const emit = defineEmits<{
  status: [status: EditableMeasureStatus];
  priority: [priority: MeasurePriority | null];
  doneOn: [day: string];
  edit: [];
}>();

const { t, te, locale } = useI18n();
const localePath = useLocalePath();

const heading = ref<HTMLElement | null>(null);
defineExpose({
  focusHeading: () => heading.value?.focus({ preventScroll: true }),
});

const NONE = "none";
const SEGMENTS = ["planned", "in_progress", "done"] as const;
const segments = computed(() =>
  SEGMENTS.map((value) => ({
    value,
    label: t(`measures.status.${value}`),
  })),
);
/* A dismissed measure has no segment lit; choosing one reopens it. */
const segment = computed(() =>
  (SEGMENTS as readonly string[]).includes(props.measure.status)
    ? props.measure.status
    : "",
);

const priorities = computed(() => [
  { value: NONE, label: t("measures.priority.none") },
  ...[...MEASURE_PRIORITIES].reverse().map((value) => ({
    value: value as string,
    label: t(`measures.priority.${value}`),
  })),
]);

function pickPriority(value: unknown) {
  emit("priority", value === NONE ? null : (value as MeasurePriority));
}

/* A date field fires `change` for every keystroke that leaves a valid date:
   typing a year passes 0002 and 0020 on the way. So the day is sent when the
   field is left, on Enter, or after a pause, and only if it is a plausible day. */
const DONE_ON_PAUSE_MS = 700;
let doneOnTimer: ReturnType<typeof setTimeout> | null = null;
const stopTimer = () => {
  if (doneOnTimer) clearTimeout(doneOnTimer);
  doneOnTimer = null;
};
onBeforeUnmount(stopTimer);

const plausibleDay = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  value >= MEASURE_MIN_DONE_ON &&
  value <= props.today;

/* The field keeps what was typed in a value of its own, so a day that is
   turned down has to be put back there, not only in the DOM. */
const doneOnValue = ref(props.measure.doneOn ?? "");
watch([() => props.measure.doneOn, () => props.failures], () => {
  doneOnValue.value = props.measure.doneOn ?? "";
});

function commitDoneOn(field: HTMLInputElement, leaving: boolean) {
  stopTimer();
  const value = field.value;
  if (plausibleDay(value)) {
    if (value !== props.measure.doneOn) emit("doneOn", value);
  } else if (leaving) {
    field.value = props.measure.doneOn ?? "";
    doneOnValue.value = props.measure.doneOn ?? "";
  }
}

function typedDoneOn(event: Event) {
  const field = event.target as HTMLInputElement;
  stopTimer();
  doneOnTimer = setTimeout(() => commitDoneOn(field, false), DONE_ON_PAUSE_MS);
}
const leaveDoneOn = (event: Event) =>
  commitDoneOn(event.target as HTMLInputElement, true);

const createdDay = computed(() => timestampIsoDay(props.measure.createdAt));
const history = computed(() => historyEntries(props.measure, createdDay.value));
const effect = computed(() =>
  props.measure.status === "done" && props.measure.effect
    ? effectLines(props.measure.effect, locale.value)
    : null,
);
const effectLabel = (line: { key: string; basis: string }) =>
  line.key === "position"
    ? t("measures.list.detail.position")
    : t(
        line.basis === "pages"
          ? "measures.list.detail.clicksPages"
          : "measures.list.detail.clicksKeywords",
      );

const evidence = computed(() => props.measure.evidence);
const columns = computed(() =>
  evidence.value ? evidenceColumns(evidence.value, t, locale.value) : [],
);
const gapTitle = computed(() => {
  const key = evidence.value ? gapTitleKey(evidence.value.gapKey) : "";
  return key && te(key) ? t(key) : (evidence.value?.gapKey ?? "");
});
const comparisonPath = computed(() =>
  evidence.value
    ? `${localePath(
        `/project/${props.projectId}/serp-tracking/rankings/${encodeURIComponent(evidence.value.trackedKeywordId)}/page-comparison`,
      )}?analysis=${encodeURIComponent(evidence.value.comparisonId)}`
    : null,
);

const keywordPath = (trackedId: string) =>
  localePath(
    `/project/${props.projectId}/serp-tracking/rankings/${encodeURIComponent(trackedId)}`,
  );
const pagePath = (pageId: string) =>
  localePath(
    `/project/${props.projectId}/onpage/pages/${encodeURIComponent(pageId)}`,
  );

const sectionHeading = "text-[13.5px] font-medium text-fg";
const rowClass =
  "flex items-baseline justify-between gap-4 border-b border-line-soft py-2.5 text-sm last:border-b-0";
</script>

<template>
  <div
    class="rounded-xl bg-card px-[22px] py-5 shadow-card"
    :aria-busy="saving"
  >
    <h2
      ref="heading"
      tabindex="-1"
      class="text-[19px] font-medium break-words text-fg focus-visible:outline-2 focus-visible:outline-ring"
    >
      {{ measure.title }}
    </h2>

    <div
      v-if="measure.status === 'suggested'"
      class="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-fg-2"
    >
      <AppMeasureStatusChip status="suggested" />
      {{
        $t("measures.list.detail.suggestedOn", {
          date: formatShortDay(createdDay, locale),
        })
      }}
    </div>

    <p
      v-if="measure.description"
      class="mt-2.5 text-sm leading-relaxed whitespace-pre-line text-fg-2"
    >
      {{ measure.description }}
    </p>

    <div
      v-if="measure.status === 'suggested'"
      class="mt-5 flex flex-wrap items-center gap-2"
    >
      <AppCapabilityGate
        capability="project.write"
        :label="$t('measures.list.detail.accept')"
      >
        <RhButton @click="emit('status', 'planned')">
          {{ $t("measures.list.detail.accept") }}
        </RhButton>
      </AppCapabilityGate>
      <AppCapabilityGate capability="project.write">
        <RhButton variant="secondary" @click="emit('status', 'dismissed')">
          {{ $t("measures.list.detail.dismiss") }}
        </RhButton>
      </AppCapabilityGate>
    </div>
    <div v-else class="mt-5 flex flex-wrap items-center justify-between gap-2">
      <AppCapabilityGate capability="project.write">
        <RhSegmented
          :model-value="segment"
          :options="segments"
          :label="$t('measures.list.detail.status')"
          @update:model-value="emit('status', $event as EditableMeasureStatus)"
        />
        <template #locked>
          <AppMeasureStatusChip :status="measure.status" />
        </template>
      </AppCapabilityGate>
      <AppCapabilityGate
        v-if="measure.status !== 'dismissed'"
        capability="project.write"
      >
        <RhButton variant="secondary" @click="emit('status', 'dismissed')">
          {{ $t("measures.list.detail.dismiss") }}
        </RhButton>
      </AppCapabilityGate>
    </div>

    <div
      class="mt-5 grid gap-3"
      :class="measure.status === 'done' ? 'sm:grid-cols-2' : ''"
    >
      <div class="min-w-0">
        <p :class="sectionHeading">{{ $t("measures.list.detail.priority") }}</p>
        <AppCapabilityGate capability="project.write">
          <Select
            :model-value="measure.priority ?? NONE"
            @update:model-value="pickPriority"
          >
            <SelectTrigger
              class="mt-2 h-[36px] w-full rounded-md border border-line bg-field px-3 text-sm text-fg shadow-none"
              :aria-label="$t('measures.list.detail.priority')"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start">
              <SelectItem
                v-for="option in priorities"
                :key="option.value"
                :value="option.value"
              >
                {{ option.label }}
              </SelectItem>
            </SelectContent>
          </Select>
          <template #locked>
            <p class="mt-2 text-sm text-fg">
              {{
                measure.priority
                  ? $t(`measures.priority.${measure.priority}`)
                  : "–"
              }}
            </p>
          </template>
        </AppCapabilityGate>
      </div>
      <AppCapabilityGate
        v-if="measure.status === 'done'"
        capability="project.write"
      >
        <label class="block min-w-0">
          <span :class="sectionHeading">{{
            $t("measures.list.detail.doneOn")
          }}</span>
          <Input
            :key="failures"
            v-model="doneOnValue"
            class="mt-2 [&_input]:h-[36px]"
            type="date"
            :min="MEASURE_MIN_DONE_ON"
            :max="today"
            :readonly="saving"
            @change="typedDoneOn"
            @blur="leaveDoneOn"
            @keydown.enter="leaveDoneOn"
          />
        </label>
        <template #locked>
          <div class="min-w-0">
            <p :class="sectionHeading">
              {{ $t("measures.list.detail.doneOn") }}
            </p>
            <p class="mt-2 text-sm text-fg">
              {{ measure.doneOn ? formatIsoDay(measure.doneOn, locale) : "–" }}
            </p>
          </div>
        </template>
      </AppCapabilityGate>
    </div>

    <section v-if="effect" class="mt-6">
      <h3 :class="sectionHeading">{{ $t("measures.list.detail.effect") }}</h3>
      <dl class="mt-1.5">
        <div v-for="line in effect" :key="line.key" :class="rowClass">
          <dt class="text-fg-2">{{ effectLabel(line) }}</dt>
          <dd class="text-right tabular-nums">
            <template v-if="line.state === 'pending'">
              {{
                $t("measures.list.detail.from", {
                  date: formatIsoDay(line.completeFrom, locale),
                })
              }}
            </template>
            <template v-else-if="line.state === 'ready'">
              <span class="text-fg-2"
                >{{ line.before }} → {{ line.after }}</span
              >
              <span
                v-if="line.change"
                class="ml-2 font-medium"
                :class="DELTA_TONE_CLASS[line.tone]"
                >{{ line.change }}</span
              >
              <span v-if="line.partial" class="block text-[12.5px] text-fg-3">{{
                $t("measures.list.detail.completeFrom", {
                  date: formatIsoDay(line.completeFrom, locale),
                })
              }}</span>
            </template>
            <template v-else>–</template>
          </dd>
        </div>
      </dl>
    </section>

    <section
      v-if="measure.keywords.length || measure.pages.length"
      class="mt-6"
    >
      <h3 :class="sectionHeading">{{ $t("measures.list.detail.affects") }}</h3>
      <dl class="mt-1.5">
        <div
          v-for="keyword in measure.keywords"
          :key="`k:${keyword.text}`"
          :class="rowClass"
        >
          <dt class="text-fg-2">{{ $t("measures.list.detail.keyword") }}</dt>
          <dd class="min-w-0 text-right break-words">
            <NuxtLink
              v-if="keyword.trackedId"
              class="rh-link"
              :to="keywordPath(keyword.trackedId)"
              >{{ keyword.text }}</NuxtLink
            >
            <template v-else>{{ keyword.text }}</template>
          </dd>
        </div>
        <div
          v-for="page in measure.pages"
          :key="`p:${page.url}`"
          :class="rowClass"
        >
          <dt class="text-fg-2">{{ $t("measures.list.detail.page") }}</dt>
          <dd class="min-w-0 text-right break-all">
            <NuxtLink
              v-if="page.pageId"
              class="rh-link"
              :to="pagePath(page.pageId)"
              >{{ measurePageLabel(page.url, domain) }}</NuxtLink
            >
            <template v-else>{{ measurePageLabel(page.url, domain) }}</template>
          </dd>
        </div>
      </dl>
    </section>

    <section v-if="evidence" class="mt-6">
      <h3 :class="sectionHeading">
        {{
          $t("measures.list.detail.comparison", {
            date: formatTimestampDay(evidence.comparedAt, locale),
          })
        }}
      </h3>
      <div class="mt-2.5 rounded-lg border border-line px-[17px] py-4">
        <p class="text-sm font-medium text-fg">{{ gapTitle }}</p>
        <dl
          class="mt-3 grid gap-x-4 gap-y-3"
          :class="columns.length === 3 ? 'grid-cols-3' : 'grid-cols-2'"
        >
          <div
            v-for="(column, index) in columns"
            :key="index"
            class="flex min-w-0 flex-col"
          >
            <dt class="flex items-start gap-1.5 text-[12.5px] text-fg-2">
              <span
                class="mt-[5px] size-2 shrink-0 rounded-[2px]"
                :class="COLUMN_BAR_CLASS[COLUMN_COLOR[index] ?? 'grey']"
                aria-hidden="true"
              />
              <span class="min-w-0 [overflow-wrap:anywhere]">{{
                column.label
              }}</span>
            </dt>
            <dd
              class="mt-auto pt-1 text-xl font-medium break-words"
              :class="column.bad ? 'text-red' : 'text-fg'"
            >
              {{ column.value }}
            </dd>
          </div>
        </dl>
        <div
          v-if="comparisonPath"
          class="mt-3.5 border-t border-line-soft pt-3 text-right text-[13px]"
        >
          <NuxtLink class="rh-link" :to="comparisonPath">
            {{ $t("measures.list.detail.openComparison") }}
          </NuxtLink>
        </div>
      </div>
    </section>

    <section class="mt-6">
      <h3 :class="sectionHeading">{{ $t("measures.list.detail.history") }}</h3>
      <ol class="mt-1.5">
        <li
          v-for="entry in history"
          :key="entry.key"
          class="flex gap-4 border-b border-line-soft py-2.5 text-sm last:border-b-0"
        >
          <span class="w-12 shrink-0 text-fg-3 tabular-nums">{{
            formatShortDay(entry.day, locale)
          }}</span>
          <span>{{ $t(`measures.list.detail.${entry.key}`) }}</span>
        </li>
      </ol>
    </section>

    <AppCapabilityGate
      capability="project.write"
      :label="$t('measures.list.detail.edit')"
      class="mt-5"
    >
      <RhButton class="mt-5" variant="secondary" @click="emit('edit')">
        {{ $t("measures.list.detail.edit") }}
      </RhButton>
    </AppCapabilityGate>
  </div>
</template>
