<script setup lang="ts">
import type { BulkChange } from "~/utils/bulk-change";
import {
  SERP_FETCH_FREQUENCIES,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";

/* Sets the fetch frequency of every keyword in the group. A change that raises
   the monthly cost is confirmed first. */
const props = defineProps<{
  projectId: string;
  keywords: {
    id: string;
    active: boolean;
    fetchFrequency: SerpFetchFrequency;
  }[];
}>();
const emit = defineEmits<{ applied: [] }>();

const { t } = useI18n();
const selectId = useId();

const bulkFrequency = ref<SerpFetchFrequency>("medium");
const pending = ref<BulkChange | null>(null);
const appliedCount = ref<number | null>(null);

function applyBulkFrequency() {
  const ids = props.keywords.map((keyword) => keyword.id);
  if (ids.length === 0) return;
  appliedCount.value = null;
  pending.value = { ids, fetchFrequency: bulkFrequency.value };
}

function onDone(updated: number) {
  pending.value = null;
  appliedCount.value = updated;
  emit("applied");
}
</script>

<template>
  <div class="min-w-0">
    <label :for="selectId" class="mb-2 block text-[17px] font-medium text-fg">
      {{ t("serp.groupDetail.setFrequencyLabel") }}
    </label>
    <div class="flex flex-wrap gap-2">
      <Select
        :model-value="bulkFrequency"
        @update:model-value="
          bulkFrequency = $event as SerpFetchFrequency;
          pending = null;
        "
      >
        <SelectTrigger
          :id="selectId"
          class="h-[34px] min-w-0 rounded-md border-0 bg-raised px-3 text-sm text-fg shadow-none focus-visible:ring-0 dark:bg-raised dark:hover:bg-raised"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent align="start">
          <SelectItem
            v-for="tier in SERP_FETCH_FREQUENCIES"
            :key="tier"
            :value="tier"
          >
            {{ t(`serp.keywordsPage.frequencyLabels.${tier}`) }}
          </SelectItem>
        </SelectContent>
      </Select>
      <RhButton
        variant="secondary"
        class="disabled:cursor-default disabled:opacity-50"
        :disabled="pending !== null || keywords.length === 0"
        @click="applyBulkFrequency"
      >
        {{ t("detail.serpGroup.apply") }}
      </RhButton>
    </div>
    <AppKeywordBulkConfirm
      v-if="pending"
      :key="JSON.stringify(pending)"
      class="mt-2.5"
      :project-id="projectId"
      :change="pending"
      :rows="keywords"
      @done="onDone"
      @closed="pending = null"
    />
    <p
      v-else-if="appliedCount !== null"
      role="status"
      class="mt-2 text-sm text-fg-2"
    >
      {{
        t(
          "serp.groupDetail.setFrequencySuccess",
          { count: appliedCount },
          appliedCount,
        )
      }}
    </p>
  </div>
</template>
