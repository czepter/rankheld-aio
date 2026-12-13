<script setup lang="ts">
/* A filter chip "Volumen ab 100" that opens its two bounds. */
import { computed, ref, watch } from "vue";

import { rangeLabel, rangeOf, type Range } from "~/utils/research-ui";

const model = defineModel<Range | undefined>({ required: true });
const props = withDefaults(defineProps<{ label: string; digits?: number }>(), {
  digits: 0,
});
const emit = defineEmits<{ enter: [] }>();

const { t, locale } = useI18n();

const min = ref("");
const max = ref("");
watch(
  model,
  (range) => {
    if (JSON.stringify(rangeOf(min.value, max.value)) === JSON.stringify(range))
      return;
    min.value = range?.min === undefined ? "" : String(range.min);
    max.value = range?.max === undefined ? "" : String(range.max);
  },
  { immediate: true },
);
function write() {
  model.value = rangeOf(min.value, max.value);
}

const shown = computed(() =>
  rangeLabel(model.value, locale.value, t, props.digits),
);

const INPUT =
  "h-[34px] w-full rounded-md border border-line bg-field px-2.5 text-sm text-fg focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-ring/50";
</script>

<template>
  <Popover>
    <PopoverTrigger as-child>
      <button
        type="button"
        class="inline-flex h-[34px] cursor-pointer items-center gap-2 rounded-md bg-raised px-3 text-[13.5px] whitespace-nowrap text-fg hover:bg-btn-hover"
        data-range-filter
      >
        <span class="text-fg-3">{{ label }}</span>
        {{ shown }}
        <Icon
          name="lucide:chevron-down"
          class="size-3.5 text-fg-3"
          aria-hidden="true"
        />
      </button>
    </PopoverTrigger>
    <PopoverContent align="start" class="w-60 p-3">
      <form
        class="flex items-end gap-2"
        @submit.prevent="emit('enter')"
        @input="write"
      >
        <label class="flex-1 text-xs text-fg-3">
          {{ t("research.shared.min") }}
          <input v-model="min" inputmode="decimal" :class="INPUT" />
        </label>
        <label class="flex-1 text-xs text-fg-3">
          {{ t("research.shared.max") }}
          <input v-model="max" inputmode="decimal" :class="INPUT" />
        </label>
        <button type="submit" class="sr-only">
          {{ t("research.shared.apply") }}
        </button>
      </form>
    </PopoverContent>
  </Popover>
</template>
