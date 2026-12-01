<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    label: string;
    modelValue: string[];
    placeholder?: string;
    suggestions?: string[];
  }>(),
  {
    placeholder: undefined,
    suggestions: () => [],
  },
);

const emit = defineEmits<{
  "update:modelValue": [value: string[]];
}>();

const query = ref("");
const isOpen = ref(false);

const normalizedValues = computed(() =>
  Array.from(new Set(props.modelValue.map((item) => item.trim()))).filter(
    Boolean,
  ),
);

const filteredSuggestions = computed(() => {
  const needle = query.value.trim().toLowerCase();
  return props.suggestions
    .filter((item) => !normalizedValues.value.includes(item))
    .filter((item) => !needle || item.toLowerCase().includes(needle))
    .slice(0, 8);
});

function updateValues(nextValues: string[]) {
  emit(
    "update:modelValue",
    Array.from(new Set(nextValues.map((item) => item.trim()))).filter(Boolean),
  );
}

function addValue(value = query.value) {
  const nextValue = value.trim();
  if (!nextValue) return;

  updateValues([...normalizedValues.value, nextValue]);
  query.value = "";
  isOpen.value = false;
}

function removeValue(value: string) {
  updateValues(normalizedValues.value.filter((item) => item !== value));
}
</script>

<template>
  <div>
    <span class="mb-1.5 block text-xs font-medium text-muted-foreground">
      {{ label }}
    </span>
    <div class="relative">
      <div
        class="min-h-20 rounded-md border border-input bg-transparent px-2 py-2 transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50"
      >
        <div class="flex flex-wrap gap-1.5">
          <span
            v-for="value in normalizedValues"
            :key="value"
            class="inline-flex max-w-full items-center gap-1 rounded-sm border border-border bg-secondary px-2 py-1 text-xs"
          >
            <span class="truncate">{{ value }}</span>
            <button
              type="button"
              class="text-muted-foreground hover:text-foreground"
              :aria-label="$t('detail.noteModal.removeLink', { value })"
              @click="removeValue(value)"
            >
              <Icon name="lucide:x" class="size-3" aria-hidden="true" />
            </button>
          </span>
          <input
            v-model="query"
            class="min-w-28 flex-1 bg-transparent px-1 py-1 text-sm outline-none placeholder:text-muted-foreground"
            :placeholder="placeholder ?? $t('detail.noteModal.addLink')"
            autocomplete="off"
            @focus="isOpen = true"
            @input="isOpen = true"
            @keydown.enter.prevent="addValue()"
            @keydown.escape="isOpen = false"
          />
        </div>
      </div>
      <div
        v-if="isOpen && (filteredSuggestions.length > 0 || query.trim())"
        class="absolute z-10 mt-1 max-h-44 w-full overflow-auto rounded-md border border-border bg-popover p-1 shadow-lg"
      >
        <button
          v-for="option in filteredSuggestions"
          :key="option"
          type="button"
          class="flex w-full items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-secondary"
          @mousedown.prevent="addValue(option)"
        >
          <span class="truncate">{{ option }}</span>
          <Icon
            name="lucide:plus"
            class="size-3.5 text-muted-foreground"
            aria-hidden="true"
          />
        </button>
        <button
          v-if="query.trim() && !normalizedValues.includes(query.trim())"
          type="button"
          class="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm text-muted-foreground hover:bg-secondary hover:text-foreground"
          @mousedown.prevent="addValue()"
        >
          <Icon name="lucide:plus" class="size-3.5" aria-hidden="true" />
          <span class="truncate">{{ query.trim() }}</span>
        </button>
      </div>
    </div>
  </div>
</template>
