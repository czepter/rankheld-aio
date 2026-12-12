<script setup lang="ts">
import {
  SERP_FETCH_FREQUENCIES,
  type SerpFetchFrequency,
} from "~~/shared/utils/serp-fetch-frequency";

/* Sets the fetch frequency of every keyword in the group. */
const props = defineProps<{ projectId: string; keywordIds: string[] }>();
const emit = defineEmits<{ applied: [] }>();

const { t } = useI18n();
const selectId = useId();

const bulkFrequency = ref<SerpFetchFrequency>("medium");
const applying = ref(false);
const appliedCount = ref<number | null>(null);
const failed = ref(false);

async function applyBulkFrequency() {
  const ids = props.keywordIds;
  if (ids.length === 0) return;
  applying.value = true;
  failed.value = false;
  appliedCount.value = null;
  try {
    await $fetch(
      `/api/projects/${encodeURIComponent(props.projectId)}/tracked-keywords/bulk-frequency`,
      { method: "POST", body: { ids, fetchFrequency: bulkFrequency.value } },
    );
    appliedCount.value = ids.length;
    emit("applied");
  } catch {
    failed.value = true;
  } finally {
    applying.value = false;
  }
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
        @update:model-value="bulkFrequency = $event as SerpFetchFrequency"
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
        :disabled="applying || keywordIds.length === 0"
        @click="applyBulkFrequency"
      >
        {{ t("detail.serpGroup.apply") }}
      </RhButton>
    </div>
    <p v-if="failed" role="alert" class="mt-2 text-sm text-red">
      {{ t("detail.serpGroup.frequencyError") }}
    </p>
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
