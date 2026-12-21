<script setup lang="ts">
import type {
  ComparisonMeasuresResponse,
  GapMeasure,
  MeasureDto,
} from "~~/shared/types/measures";
import type { PageComparisonDto } from "~~/shared/types/page-comparison";
import { gapAnchor } from "~~/shared/utils/page-comparison-gaps";
import { buildGapRows } from "~~/shared/utils/page-comparison-rows-overview";

const props = defineProps<{
  cmp: PageComparisonDto;
  projectId: string;
  ownUrl: string;
  keyword: string;
}>();

const { t, locale } = useI18n();
const localePath = useLocalePath();
const { $toast } = useNuxtApp();
const rows = computed(() => buildGapRows(props.cmp, t, locale.value));
const cols = computed(() => (props.cmp.pages.length === 3 ? 3 : 2));
const gaps = computed(() => props.cmp.derived.gaps);

/* The measures made from the gaps, by gap key. A failure only means the rows
   offer to create one. */
const measures = ref<Record<string, GapMeasure>>({});
watch(
  () => props.cmp.id,
  async (id) => {
    measures.value = {};
    if (!import.meta.client) return;
    try {
      const answer = await $fetch<ComparisonMeasuresResponse>(
        `/api/projects/${encodeURIComponent(props.projectId)}/page-comparisons/${encodeURIComponent(id)}/measures`,
      );
      if (props.cmp.id === id) measures.value = answer.measures;
    } catch (error) {
      console.error("Failed to load measures of comparison", error);
    }
  },
  { immediate: true },
);

const open = ref(false);
/* The row whose button became a link while its drawer was open: the drawer
   cannot give the focus back to a button that is gone. */
const focusKey = ref<string | null>(null);
watch(open, (isOpen) => {
  const key = focusKey.value;
  if (isOpen || !key || !import.meta.client) return;
  focusKey.value = null;
  setTimeout(() => {
    document
      .querySelector<HTMLElement>(`[data-measure-link="${key}"]`)
      ?.focus();
  }, 0);
});
const pendingKey = ref<string | null>(null);

function createMeasure(key: string) {
  pendingKey.value = key;
  open.value = true;
}

function onSaved({
  measure,
  created,
}: {
  measure: MeasureDto;
  created: boolean;
}) {
  /* The measure names its own gap; the drawer cannot be closed while it saves,
     so the opened row is the fallback only. */
  const key = measure.evidence?.gapKey ?? pendingKey.value;
  if (key) {
    measures.value = {
      ...measures.value,
      [key]: {
        id: measure.id,
        title: measure.title,
        status: measure.status,
      },
    };
    focusKey.value = key;
  }
  pendingKey.value = null;
  $toast.success(
    t(created ? "measures.form.gapCreated" : "measures.form.gapExists"),
  );
}

const measureLink = (id: string) => ({
  path: localePath(`/project/${props.projectId}/measures`),
  query: { measure: id },
});
</script>

<template>
  <AppPageComparisonCard
    v-if="rows.length > 0"
    id="groesste-abstaende"
    :title="$t('pageComparison.sections.gaps')"
  >
    <AppPageComparisonRow
      v-for="(row, index) in rows"
      :key="row.key"
      :row="{ ...row, sub: undefined }"
      :cols="cols"
    >
      <template #label-action>
        <span class="text-[12.5px] text-fg-3">
          <a :href="`#${gapAnchor(gaps[index]!.area)}`" class="hover:text-fg-2">
            {{ row.sub }}
          </a>
          <template v-if="measures[row.key]">
            ·
            <span class="inline-flex items-center gap-2 align-middle">
              <AppMeasureStatusChip :status="measures[row.key]!.status" />
              <NuxtLink
                :to="measureLink(measures[row.key]!.id)"
                :data-measure-link="row.key"
                class="rh-link"
              >
                {{ $t("measures.form.gapOpen") }}
              </NuxtLink>
            </span>
          </template>
          <AppCapabilityGate v-else capability="project.write">
            ·
            <button
              type="button"
              class="rh-link"
              @click="createMeasure(row.key)"
            >
              {{ $t("measures.form.gapCreate") }}
            </button>
          </AppCapabilityGate>
        </span>
      </template>
    </AppPageComparisonRow>
    <AppMeasureDrawer
      v-model:open="open"
      :project-id="projectId"
      :comparison="{ id: cmp.id, gapKey: pendingKey ?? '' }"
      :default-title="pendingKey ? $t(`measures.gapTask.${pendingKey}`) : ''"
      :default-keywords="[keyword]"
      :default-pages="[ownUrl]"
      @saved="onSaved"
    />
  </AppPageComparisonCard>
</template>
