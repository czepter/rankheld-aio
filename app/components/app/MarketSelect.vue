<script setup lang="ts">
/* A market as one field, "Jena · Deutsch", that opens the location picker. */
const locationCode = defineModel<number | null>("locationCode", {
  required: true,
});
const languageCode = defineModel<string | null>("languageCode", {
  required: true,
});
defineProps<{ label: string }>();

const { market } = useMarketNames();
const shown = computed(() =>
  locationCode.value !== null && languageCode.value
    ? market(locationCode.value, languageCode.value)
    : "",
);
</script>

<template>
  <Popover>
    <PopoverTrigger as-child>
      <button
        type="button"
        class="flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-line bg-field px-3 text-left text-sm text-fg focus-visible:outline-2 focus-visible:outline-ring/50"
        :aria-label="shown ? `${label}: ${shown}` : label"
      >
        <span class="truncate">{{ shown }}</span>
        <Icon
          name="lucide:chevron-down"
          class="size-4 shrink-0 text-fg-3"
          aria-hidden="true"
        />
      </button>
    </PopoverTrigger>
    <PopoverContent align="start" class="w-72">
      <Suspense>
        <AppSerpLocationPicker
          v-model:location-code="locationCode"
          v-model:language-code="languageCode"
        />
      </Suspense>
    </PopoverContent>
  </Popover>
</template>
