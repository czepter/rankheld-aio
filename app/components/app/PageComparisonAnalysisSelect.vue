<script setup lang="ts">
import { formatDateTime } from "~~/shared/utils/detail-format";
import type { PageComparisonListItemDto } from "~~/shared/types/page-comparison";

/* The analyses of this keyword, newest first, as one select. */
const props = defineProps<{
  list: PageComparisonListItemDto[];
  selectedId: string | null;
}>();
const emit = defineEmits<{ select: [id: string] }>();

const { t, locale } = useI18n();

/* The filter adds the colon itself. */
const label = computed(() =>
  t("pageComparison.analysisLabel").replace(/:\s*$/, ""),
);
const options = computed(() =>
  props.list.map((item) => ({
    value: item.id,
    label: formatDateTime(item.createdAt, locale.value),
  })),
);
const current = computed(() => props.selectedId ?? props.list[0]?.id ?? "");
</script>

<template>
  <AppPrototypeSelectFilter
    :label="label"
    :model-value="current"
    :options="options"
    @update:model-value="emit('select', $event)"
  />
</template>
