<script setup lang="ts">
/* Nothing is tracked yet: add keywords, or take the best queries of the list. */
import type { StrikingDistanceResponse } from "~~/shared/types/striking-distance";

const props = defineProps<{ projectId: string }>();
const emit = defineEmits<{ tracked: [] }>();

const { data } = useSectionResource<StrikingDistanceResponse>(
  props.projectId,
  "search-console/opportunities",
  "limit=5&offset=0&sort=score",
);
const top = computed(() => (data.value?.rows ?? []).map((row) => row.query));
const price = useTrackEstimate(props.projectId, top);
const topOpen = ref(false);
</script>

<template>
  <AppChanceState :title="$t('chances.serp.empty.title')">
    <div class="flex flex-wrap items-center justify-center gap-3">
      <AppCapabilityGate
        capability="project.spend"
        :label="$t('chances.serp.empty.track')"
      >
        <AppTrackKeywordDialog
          :project-id="projectId"
          :trigger-label="$t('chances.serp.empty.track')"
          @tracked="emit('tracked')"
        />
      </AppCapabilityGate>
      <AppCapabilityGate
        v-if="top.length"
        capability="project.spend"
        :label="$t('chances.serp.empty.topQueries')"
      >
        <RhButton variant="secondary" @click="topOpen = true">
          {{ $t("chances.serp.empty.topQueries") }}
        </RhButton>
        <span v-if="price.first.value" class="text-[13px] text-fg-3">{{
          price.first.value
        }}</span>
        <AppTrackKeywordDialog
          v-model:open="topOpen"
          hide-trigger
          :project-id="projectId"
          :initial-keywords="top"
          @tracked="emit('tracked')"
        />
      </AppCapabilityGate>
    </div>
  </AppChanceState>
</template>
