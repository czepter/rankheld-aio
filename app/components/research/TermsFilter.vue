<script setup lang="ts">
/* A filter chip that holds a list of terms, typed with commas. */
import { computed, ref, watch } from "vue";

import { termsOf } from "~/utils/research-ui";

const model = defineModel<string[]>({ required: true });
defineProps<{
  label: string;
  /** Shown while the list is empty, e.g. "Kein Begriff". */
  emptyText?: string;
  /** Replaces the listed terms on the chip, e.g. "2 von 50". */
  summary?: string;
  placeholder?: string;
}>();
const emit = defineEmits<{ enter: [] }>();

const { t } = useI18n();

const text = ref("");
watch(
  model,
  (terms) => {
    if (JSON.stringify(termsOf(text.value)) === JSON.stringify(terms)) return;
    text.value = terms.join(", ");
  },
  { immediate: true },
);

const shown = computed(() => {
  if (model.value.length === 0) return null;
  if (model.value.length <= 2) return model.value.join(", ");
  return t("research.shared.terms", { count: model.value.length });
});
</script>

<template>
  <Popover>
    <PopoverTrigger as-child>
      <button
        type="button"
        class="inline-flex h-[34px] max-w-full cursor-pointer items-center gap-2 rounded-md bg-raised px-3 text-[13.5px] whitespace-nowrap text-fg hover:bg-btn-hover"
        data-terms-filter
      >
        <span class="text-fg-3">{{ label }}</span>
        <span class="truncate">{{ summary ?? shown ?? emptyText }}</span>
        <Icon
          name="lucide:chevron-down"
          class="size-3.5 shrink-0 text-fg-3"
          aria-hidden="true"
        />
      </button>
    </PopoverTrigger>
    <PopoverContent align="start" class="w-72 p-3">
      <form @submit.prevent="emit('enter')">
        <label class="block text-xs text-fg-3">
          {{ label }}
          <input
            v-model="text"
            :placeholder="placeholder ?? t('research.shared.commaSeparated')"
            class="mt-1 h-[34px] w-full rounded-md border border-line bg-field px-2.5 text-sm text-fg placeholder:text-fg-3 focus-visible:border-ring focus-visible:outline-2 focus-visible:outline-ring/50"
            @input="model = termsOf(text)"
          />
        </label>
      </form>
    </PopoverContent>
  </Popover>
</template>
