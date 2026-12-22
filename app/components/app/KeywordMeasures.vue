<script setup lang="ts">
import type { MeasureDto, MeasuresResponse } from "~~/shared/types/measures";
import { ACTIVE_MEASURE_STATUSES } from "~~/shared/types/measures";
import { keywordMeasuresKey } from "~/composables/useMeasureCount";
import { keywordNoteKey } from "~/utils/keyword-detail-match";

/* The open measures of one keyword, top of the keyword page's rail. Loaded in
   the browser, so it never holds the page back; nothing is drawn without any. */
const props = defineProps<{ projectId: string; keyword: string }>();
const emit = defineEmits<{ changed: [] }>();

const { t } = useI18n();
const localePath = useLocalePath();
const actions = useMeasureActions(props.projectId);

const { data } = useAsyncData(
  () => keywordMeasuresKey(props.projectId),
  () =>
    $fetch<MeasuresResponse>(
      `/api/projects/${encodeURIComponent(props.projectId)}/measures`,
    ),
  { server: false, lazy: true, default: () => null },
);

const isActive = (measure: MeasureDto) =>
  ACTIVE_MEASURE_STATUSES.some((status) => status === measure.status);
const matches = (measure: MeasureDto) => {
  const wanted = keywordNoteKey(props.keyword);
  return (
    wanted !== "" &&
    measure.keywords.some((entry) => keywordNoteKey(entry.text) === wanted)
  );
};

/* A ticked measure stays in the list, ticked, until the page is loaded again. */
const shown = ref<MeasureDto[]>([]);
watch(
  [data, () => props.keyword],
  ([loaded]) => {
    shown.value = (loaded?.measures ?? []).filter(
      (measure) => isActive(measure) && matches(measure),
    );
  },
  { immediate: true },
);

const replace = (measure: MeasureDto) => {
  shown.value = shown.value.map((entry) =>
    entry.id === measure.id ? measure : entry,
  );
  emit("changed");
};

/* A second tick while one is saving would send it twice, with two toasts. */
const saving = ref<string[]>([]);
async function tick(measure: MeasureDto) {
  if (saving.value.includes(measure.id)) return;
  saving.value = [...saving.value, measure.id];
  try {
    await actions.complete(measure, replace);
  } finally {
    saving.value = saving.value.filter((id) => id !== measure.id);
  }
}

const measuresPath = (query: string) =>
  localePath(`/project/${props.projectId}/measures?${query}`);
</script>

<template>
  <RhRowList
    v-if="shown.length > 0"
    :title="$t('measures.rail.title')"
    :link-to="measuresPath(`keyword=${encodeURIComponent(keyword)}`)"
    :link-label="$t('measures.rail.all')"
  >
    <div
      v-for="measure in shown"
      :key="measure.id"
      class="flex items-center gap-3 py-3"
    >
      <AppCapabilityGate capability="project.write">
        <AppMeasureTick
          v-if="measure.status !== 'suggested'"
          :done="measure.status === 'done'"
          :disabled="measure.status === 'done' || saving.includes(measure.id)"
          :label="t('measures.rail.done', { title: measure.title })"
          @toggle="tick(measure)"
        />
        <span v-else class="size-6 shrink-0" aria-hidden="true" />
      </AppCapabilityGate>
      <NuxtLink
        :to="measuresPath(`measure=${encodeURIComponent(measure.id)}`)"
        class="min-w-0 flex-1 text-[15px] text-fg no-underline decoration-dash underline-offset-[3px] hover:underline"
      >
        {{ measure.title }}
      </NuxtLink>
      <AppMeasureStatusChip :status="measure.status" />
    </div>
  </RhRowList>
</template>
