<script setup lang="ts">
export type RhView = "chart" | "table";

const model = defineModel<RhView>({ required: true });

/* Without a name from the caller, the view's own in the page's language. */
withDefaults(defineProps<{ chartLabel?: string; tableLabel?: string }>(), {
  chartLabel: undefined,
  tableLabel: undefined,
});

const { t } = useI18n();

const segmentClass = (active: boolean) => [
  "grid h-7 min-w-[30px] cursor-pointer place-items-center rounded-[6px] px-2 transition-colors",
  active ? "bg-seg-on text-fg shadow-seg" : "text-fg-3 hover:text-fg",
];
</script>

<template>
  <div class="inline-flex gap-0.5 rounded-md bg-raised p-0.5" role="group">
    <button
      type="button"
      :class="segmentClass(model === 'chart')"
      :aria-pressed="model === 'chart'"
      :aria-label="chartLabel ?? t('common.chart')"
      :title="chartLabel ?? t('common.chart')"
      @click="model = 'chart'"
    >
      <Icon name="lucide:chart-line" class="size-4" aria-hidden="true" />
    </button>
    <button
      type="button"
      :class="segmentClass(model === 'table')"
      :aria-pressed="model === 'table'"
      :aria-label="tableLabel ?? t('common.table')"
      :title="tableLabel ?? t('common.table')"
      @click="model = 'table'"
    >
      <Icon name="lucide:table" class="size-4" aria-hidden="true" />
    </button>
  </div>
</template>
