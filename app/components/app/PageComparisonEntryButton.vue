<script setup lang="ts">
import type { PageComparisonListItemDto } from "~~/shared/types/page-comparison";

/* The button on the keyword page. With an analysis already there it goes to
   the comparison page; without one it opens the picker in place. */
const props = defineProps<{ projectId: string; trackedId: string }>();

const { t } = useI18n();
const localePath = useLocalePath();

const base = `/api/projects/${encodeURIComponent(props.projectId)}`;
const headers = import.meta.server ? useRequestHeaders(["cookie"]) : undefined;

/* `null` until the probe answered; a failed probe also sends the user to the
   sub-page, which has its own empty and error states. */
const hasAnalysis = ref<boolean | null>(null);
let probe: Promise<void> | undefined;
const pickerOpen = ref(false);

const subPage = computed(() =>
  localePath(
    `/project/${props.projectId}/serp-tracking/rankings/${encodeURIComponent(props.trackedId)}/page-comparison`,
  ),
);

onMounted(() => {
  probe = (async () => {
    try {
      const data = await $fetch<{ items: PageComparisonListItemDto[] }>(
        `${base}/tracked-keywords/${encodeURIComponent(props.trackedId)}/page-comparisons`,
        { query: { limit: 1 }, headers },
      );
      hasAnalysis.value = data.items.length > 0;
    } catch {
      hasAnalysis.value = null;
    }
  })();
});

async function onClick() {
  await probe;
  if (hasAnalysis.value === false) pickerOpen.value = true;
  else await navigateTo(subPage.value);
}

const goTo = (id: string | null) =>
  navigateTo(
    id ? `${subPage.value}?analysis=${encodeURIComponent(id)}` : subPage.value,
  );
</script>

<template>
  <!-- With an analysis the button only opens it; without one it starts one. -->
  <AppCapabilityGate
    :capability="hasAnalysis === false ? 'project.spend' : 'project.read'"
    :label="t('pageComparison.compare')"
  >
    <RhButton variant="secondary" @click="onClick">
      {{ t("pageComparison.compare") }}
    </RhButton>
  </AppCapabilityGate>
  <AppCapabilityGate capability="project.spend">
    <AppPageComparisonPicker
      v-model:open="pickerOpen"
      :project-id="projectId"
      :tracked-id="trackedId"
      @started="goTo($event.id)"
      @running="goTo"
    />
  </AppCapabilityGate>
</template>
